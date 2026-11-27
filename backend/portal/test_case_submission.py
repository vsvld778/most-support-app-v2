import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from django.db import connections
from django.test import Client, TestCase, TransactionTestCase, override_settings, skipUnlessDBFeature
from django.urls import reverse

from .models import CaseEvent, SupportCase, User


def case_data(**changes):
    return {
        "title": "Проверка подачи", "category": "other", "description": "Вымышленный вопрос",
        "preferred_language": "ru", "test_data_only": "on", **changes,
    }


@override_settings(PORTAL_INTAKE_MODE="test")
class CaseSubmissionTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create_user("owner@example.test")
        self.client.force_login(self.owner)
        self.url = reverse("case_create")

    def fresh_key(self):
        response = self.client.get(self.url)
        field = response.context["form"]["submission_id"]
        self.assertContains(response, str(field.value()))
        return str(field.value())

    def test_retry_returns_original_even_when_quota_is_full(self):
        first_payload = case_data(submission_id=self.fresh_key())
        first = self.client.post(self.url, first_payload)
        self.assertEqual(first.status_code, 302)
        for _ in range(7):
            self.assertEqual(self.client.post(self.url, case_data(submission_id=self.fresh_key())).status_code, 302)
        self.assertEqual(self.client.post(self.url, case_data(submission_id=self.fresh_key())).status_code, 429)
        self.assertRedirects(self.client.post(self.url, first_payload), first.url)
        self.assertEqual(SupportCase.objects.count(), 8)
        self.assertEqual(CaseEvent.objects.filter(event_type="created").count(), 8)

    def test_retry_does_not_consume_quota_or_modify_original(self):
        payload = case_data(submission_id=self.fresh_key())
        first = self.client.post(self.url, payload)
        for _ in range(8):
            self.assertRedirects(self.client.post(self.url, {**payload, "title": "Повтор"}), first.url)
        self.assertEqual(SupportCase.objects.get().title, payload["title"])
        self.assertEqual(self.client.post(self.url, case_data(submission_id=self.fresh_key())).status_code, 302)
        self.assertEqual(SupportCase.objects.count(), 2)

    def test_same_key_belongs_to_each_owner_independently(self):
        payload = case_data(submission_id=self.fresh_key())
        first = self.client.post(self.url, payload)
        other = User.objects.create_user("other@example.test")
        self.client.force_login(other)
        second = self.client.post(self.url, payload)
        self.assertNotEqual(first.url, second.url)
        self.assertRedirects(self.client.post(self.url, payload), second.url)
        self.assertEqual(SupportCase.objects.filter(owner=other).count(), 1)
        self.assertEqual(SupportCase.objects.filter(owner=self.owner).count(), 1)

    def test_validation_preserves_form_key_and_rejects_invalid_key(self):
        key = self.fresh_key()
        invalid = self.client.post(self.url, case_data(submission_id=key, test_data_only=""))
        self.assertEqual(invalid.context["form"]["submission_id"].value(), key)
        self.assertIn("test_data_only", invalid.context["form"].errors)
        malformed = self.client.post(self.url, case_data(submission_id="unrecognized"))
        self.assertContains(malformed, "Не удалось распознать форму")
        self.assertFalse(SupportCase.objects.exists())
        self.assertEqual(self.client.post(self.url, case_data(submission_id=key)).status_code, 302)
        self.assertEqual(SupportCase.objects.get().submission_id, uuid.UUID(key))

    def test_earlier_forms_without_key_still_submit_independently(self):
        first = self.client.post(self.url, case_data())
        second = self.client.post(self.url, case_data())
        self.assertEqual(first.status_code, 302)
        self.assertEqual(second.status_code, 302)
        self.assertNotEqual(first.url, second.url)
        self.assertEqual(SupportCase.objects.filter(submission_id=None).count(), 2)

    def test_disabled_intake_still_closes_new_and_replayed_forms(self):
        payload = case_data(submission_id=self.fresh_key())
        self.client.post(self.url, payload)
        with override_settings(PORTAL_INTAKE_MODE="disabled"):
            self.assertRedirects(self.client.post(self.url, payload), reverse("dashboard"))
            self.assertRedirects(self.client.post(self.url, case_data(submission_id=uuid.uuid4())), reverse("dashboard"))
        self.assertEqual(SupportCase.objects.count(), 1)


@override_settings(PORTAL_INTAKE_MODE="test")
class ConcurrentCaseSubmissionTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_two_simultaneous_posts_return_one_case(self):
        owner = User.objects.create_user("concurrent@example.test")
        clients = [Client(), Client()]
        for client in clients:
            client.force_login(owner)
        url = reverse("case_create")
        payload = case_data(submission_id=uuid.uuid4())
        start = Barrier(2)

        def submit(client):
            try:
                start.wait(timeout=10)
                response = client.post(url, payload)
                return response.status_code, response.url
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(submit, clients))
        self.assertEqual(results, [(302, SupportCase.objects.get().get_absolute_url())] * 2)
        self.assertEqual(CaseEvent.objects.filter(event_type="created").count(), 1)
