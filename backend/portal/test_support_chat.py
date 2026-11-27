import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest import skipUnless
from unittest.mock import patch

from django.db import connection, connections
from django.test import Client, TestCase, TransactionTestCase, override_settings
from django.urls import reverse

from .models import SupportCase, SupportChat, SupportChatMessage, User
from .platform_controls import FeatureSetting
from .staff_models import StaffMembership, StaffTeam

JSON = {"HTTP_ACCEPT": "application/json"}


@override_settings(PORTAL_INTAKE_MODE="test")
class SupportChatTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.visitor = User.objects.create_user("applicant@example.test", display_name="Заявитель")
        cls.other = User.objects.create_user("other@example.test", display_name="Другой")
        cls.operator = User.objects.create_user("fund@example.test", display_name="Дежурный")
        cls.fund, _ = StaffTeam.objects.get_or_create(slug="fund", defaults={"name": "Приём фонда"})
        cls.member = StaffMembership.objects.create(user=cls.operator, team=cls.fund, role="coordinator")
        cls.url = reverse("support_chat")
        cls.inbox = reverse("staff_chat_queue")

    def setUp(self):
        self.client.force_login(self.visitor)

    def payload(self, body="Вопрос заявителя", **kwargs):
        return {"body": body, "actor_id": str(self.visitor.pk), "submission_id": str(uuid.uuid4()),
                "consent": "on", **kwargs}

    def test_conversation_with_staff_html_and_incremental_poll(self):
        # Reading a new chat does not create an empty thread in the queue.
        self.assertContains(self.client.get(self.url), 'name="consent"')
        self.assertFalse(SupportChat.objects.exists())
        request = self.payload()
        self.assertRedirects(self.client.post(self.url, request), self.url)
        self.assertRedirects(self.client.post(self.url, request), self.url)
        chat = SupportChat.objects.get()
        self.assertTrue(chat.awaiting_reply)
        self.assertEqual(chat.policy_version, "synthetic-test")
        item = chat.messages.get()
        self.client.force_login(self.operator)
        self.assertContains(self.client.get(self.inbox), self.visitor.display_name)
        self.assertContains(self.client.get(self.inbox, {"fragment":"list"}), self.visitor.display_name)
        thread = reverse("staff_chat_detail", args=[chat.public_id])
        self.assertContains(self.client.get(thread), item.body)
        reply = self.payload("Ответ фонда", actor_id=str(self.operator.pk))
        self.assertRedirects(self.client.post(thread, reply), thread)
        self.assertRedirects(self.client.post(thread, reply), thread)
        chat.refresh_from_db()
        self.assertFalse(chat.awaiting_reply)
        self.client.force_login(self.visitor)
        response = self.client.get(self.url, {"after": item.pk}, **JSON)
        data = response.json()["chat_messages"]
        self.assertEqual([(m["from_staff"], m["body"]) for m in data], [(True, "Ответ фонда")])
        self.assertIn("no-store", response["Cache-Control"])
        self.assertNotIn(self.operator.email, str(data))
        self.assertContains(self.client.get(self.url), "Ответ фонда")
        self.assertFalse(SupportCase.objects.exists())
        self.assertRedirects(self.client.post(self.url, self.payload("Спасибо", consent="")), self.url)
        self.assertTrue(SupportChat.objects.get().awaiting_reply)

    def test_scoped_access_and_closed_intake(self):
        self.client.post(self.url, self.payload())
        chat = SupportChat.objects.get()
        thread = reverse("staff_chat_detail", args=[chat.public_id])
        self.client.force_login(self.other)
        self.assertNotContains(self.client.get(self.url), "Вопрос заявителя")
        self.assertEqual(self.client.get(thread).status_code, 403)
        self.assertEqual(self.client.get(self.inbox).status_code, 403)
        self.assertEqual(self.client.get(thread, **JSON).status_code, 403)
        StaffMembership.objects.create(user=self.other, team=self.fund, role="specialist")
        self.assertEqual(self.client.get(self.inbox).status_code, 403)
        self.client.force_login(self.operator)
        StaffMembership.objects.filter(pk=self.member.pk).update(active=False)
        self.assertEqual(self.client.get(thread).status_code, 403)
        self.client.force_login(self.visitor)
        self.assertFalse(self.client.get(self.url, **JSON).json()["can_send"])
        self.assertEqual(self.client.post(self.url, self.payload()).status_code, 403)
        StaffMembership.objects.filter(pk=self.member.pk).update(active=True)
        with override_settings(PORTAL_INTAKE_MODE="disabled"):
            state = self.client.get(self.url, **JSON).json()
            self.assertFalse(state["can_send"])
            self.assertEqual(len(state["chat_messages"]), 1)
            self.assertEqual(self.client.post(self.url, self.payload()).status_code, 403)
            self.client.force_login(self.operator)
            self.assertEqual(self.client.post(thread, self.payload(actor_id=str(self.operator.pk))).status_code, 403)
        self.client.logout()
        self.assertEqual(self.client.get(self.url, **JSON).status_code, 401)
        self.assertIn(reverse("login"), self.client.get(self.url).url)

    def test_invalid_posts_do_not_deliver_and_retry_is_idempotent(self):
        for change, status in (({"body":"   "},400), ({"body":"a" * 2001},400), ({"consent":""},400),
                               ({"actor_id":str(self.other.pk)},409), ({"submission_id":"invalid"},400)):
            self.assertEqual(self.client.post(self.url, self.payload(**change)).status_code, status)
        self.assertFalse(SupportChat.objects.exists())
        strict = Client(enforce_csrf_checks=True)
        strict.force_login(self.visitor)
        self.assertEqual(strict.post(self.url, self.payload()).status_code, 403)
        sent = self.payload()
        self.client.post(self.url, sent)
        with patch("portal.support_chat.allow_request", return_value=False):
            self.assertRedirects(self.client.post(self.url, sent), self.url)
            self.assertEqual(self.client.post(self.url, {**sent, "body":"Иное содержание"}).status_code, 409)
            self.assertEqual(self.client.post(self.url, self.payload("Новый вопрос")).status_code, 429)
        self.assertEqual(SupportChatMessage.objects.count(), 1)

    def test_live_policy_and_test_thread_are_independent(self):
        self.client.post(self.url, self.payload("Учебное сообщение"))
        with override_settings(PORTAL_INTAKE_MODE="live", PORTAL_POLICY_VERSION="v1"):
            self.assertNotContains(self.client.get(self.url), "Учебное сообщение")
            self.assertEqual(self.client.post(self.url, self.payload(consent="")).status_code, 400)
            self.assertRedirects(self.client.post(self.url, self.payload()), self.url)
            self.assertEqual(SupportChat.objects.get(is_test=False).policy_version, "v1")
            with override_settings(PORTAL_POLICY_VERSION="v2"):
                self.assertEqual(self.client.post(self.url, self.payload(consent="")).status_code, 400)
                self.assertRedirects(self.client.post(self.url, self.payload()), self.url)
                self.assertEqual(SupportChat.objects.get(is_test=False).policy_version, "v2")
            FeatureSetting.objects.update_or_create(key="intake.personal", defaults={"mode":"off"})
            self.assertEqual(self.client.post(self.url, self.payload()).status_code, 403)

    def test_history_has_an_older_page_and_delta_never_drops_a_batch(self):
        self.client.post(self.url, self.payload())
        chat = SupportChat.objects.get()
        chat.messages.bulk_create([SupportChatMessage(chat=chat, author=self.visitor, from_staff=False,
                body=str(i), submission_id=uuid.uuid4()) for i in range(55)])
        first = self.client.get(self.url)
        latest = first.context["chat_messages"]
        previous = self.client.get(first.context["previous_url"]).context["chat_messages"]
        self.assertEqual(len(latest), 50)
        self.assertEqual([m["id"] for m in previous+latest], list(chat.messages.order_by("pk").values_list("pk", flat=True)))
        batch = self.client.get(self.url, {"after":0}, **JSON).json()
        self.assertTrue(batch["has_more"])
        more = self.client.get(self.url, {"after":batch["chat_messages"][-1]["id"]}, **JSON).json()
        self.assertFalse(more["has_more"])
        self.assertEqual(len(more["chat_messages"]), 6)
        self.assertEqual(self.client.get(self.url, {"after":"9"*33}, **JSON).status_code, 400)


@skipUnless(connection.vendor == "postgresql", "PostgreSQL row-lock test")
@override_settings(PORTAL_INTAKE_MODE="test")
class ChatConcurrentTests(TransactionTestCase):
    def test_first_message_retried_by_two_workers(self):
        user = User.objects.create_user("concurrent-chat@example.test")
        operator = User.objects.create_user("coord-chat@example.test")
        team, _ = StaffTeam.objects.get_or_create(slug="fund", defaults={"name":"Фонд"})
        StaffMembership.objects.create(user=operator, team=team, role="lead")
        clients = [Client(), Client()]
        for client in clients:
            client.force_login(user)
        url = reverse("support_chat")
        payload = {"body":"Вопрос", "actor_id":str(user.pk), "submission_id":str(uuid.uuid4()), "consent":"on"}
        barrier = Barrier(2)

        def post(client):
            try:
                barrier.wait(timeout=10)
                return client.post(url, payload).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(list(pool.map(post, clients)), [302,302])
        self.assertEqual(SupportChat.objects.count(), 1)
        self.assertEqual(SupportChatMessage.objects.count(), 1)
