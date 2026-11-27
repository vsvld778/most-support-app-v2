import uuid

from django.test import Client, TestCase, override_settings
from django.urls import reverse

from .models import CaseEvent, SupportCase, User, UserWorkspace
from .platform_controls import FeatureSetting


@override_settings(PORTAL_INTAKE_MODE="test")
class DraftCaseTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("applicant@example.test")
        self.client.force_login(self.user)
        self.url = reverse("case_create")
        self.draft = {"id": "mhw4q07hj9b6", "title": "Мой вопрос", "topic": "Работа и зарплата",
                      "text": "Вымышленное описание", "files": [{"name": "private-file"}],
                      "events": [{"text": "private-note"}], "owner": "private-contact"}
        self.save_drafts([self.draft])

    def save_drafts(self, drafts):
        UserWorkspace.objects.update_or_create(owner=self.user, defaults={"data": {"modules": {"help": {"cases": drafts}}}})

    def open_draft(self):
        return self.client.get(self.url, {"draft": self.draft["id"]})

    def test_preview_only_includes_case_fields_then_requires_explicit_confirmation(self):
        preview = self.open_draft()
        form = preview.context["form"]
        self.assertEqual(form["title"].value(), self.draft["title"])
        self.assertEqual(form["description"].value(), self.draft["text"])
        self.assertEqual(form["category"].value(), SupportCase.Category.EMPLOYMENT)
        self.assertFalse(form["test_data_only"].value())
        for value in ("private-file", "private-note", "private-contact"):
            self.assertNotContains(preview, value)
        self.assertFalse(SupportCase.objects.exists())
        post = {field: form[field].value() or "" for field in form.fields}
        self.assertIn("test_data_only", self.client.post(self.url, post).context["form"].errors)
        self.assertFalse(SupportCase.objects.exists())
        post.update(test_data_only="on", description="Проверенный текст")
        saved = self.client.post(self.url, post)
        case = SupportCase.objects.get()
        self.assertRedirects(saved, case.get_absolute_url())
        self.assertEqual(case.description, "Проверенный текст")
        self.assertRedirects(self.open_draft(), case.get_absolute_url())
        self.assertRedirects(self.client.post(self.url, post), case.get_absolute_url())
        self.assertEqual(CaseEvent.objects.filter(event_type="created").count(), 1)

    def test_long_values_remain_intact_for_edit_and_uuid_ids_are_supported(self):
        self.draft.update(id=str(uuid.uuid4()), title="А" * 181, text="Б" * 6001)
        self.save_drafts([self.draft])
        response = self.open_draft()
        self.assertContains(response, "Сократите текст")
        self.assertContains(response, self.draft["title"])
        self.assertContains(response, self.draft["text"])
        self.assertEqual(response.context["form"]["submission_id"].value(), self.open_draft().context["form"]["submission_id"].value())

    def test_only_one_unambiguous_own_draft_is_available(self):
        other = User.objects.create_user("outsider@example.test")
        self.client.force_login(other)
        self.assertEqual(self.open_draft().status_code, 404)
        self.client.force_login(self.user)
        for drafts in [[self.draft, self.draft], [{"id": self.draft["id"], "title": [], "text": "x"}]]:
            self.save_drafts(drafts)
            self.assertEqual(self.open_draft().status_code, 404)
        for invalid in ("", "../x", "x" * 81):
            self.assertEqual(self.client.get(self.url, {"draft": invalid}).status_code, 404)

    @override_settings(STAFF_BASE="/staff-test")
    def test_case_pages_link_back_to_app_with_html_dashboard_fallback(self):
        case = SupportCase.objects.create(owner=self.user, category="other", title="Учебный вопрос")
        for page in [self.open_draft(), self.client.get(case.get_absolute_url())]:
            self.assertContains(page, f'href="{reverse("dashboard")}" data-requests-home="/staff-test/app/"')

    def test_inbox_recognises_older_submissions_from_this_workspace_only(self):
        inbox_url = reverse("mobile_cases")
        first = self.open_draft().context["form"]
        data = {field: first[field].value() or "" for field in first.fields}
        data["test_data_only"] = "on"
        self.assertEqual(self.client.post(self.url, data).status_code, 302)
        SupportCase.objects.bulk_create([
            SupportCase(owner=self.user, category="other", title=f"Другой вопрос {n}") for n in range(60)
        ])
        self.save_drafts([self.draft, {**self.draft, "id": "other"}, {"id": []}, {}, False])
        result = self.client.get(inbox_url).json()
        self.assertEqual(result["ownerId"], str(self.user.pk))
        self.assertEqual(result["submittedDraftIds"], [self.draft["id"]])
        self.assertEqual(len(result["cases"]), 60)
        self.assertNotIn(self.draft["title"], [card["title"] for card in result["cases"]])
        for field in ("private-file", "private-note", "private-contact"):
            self.assertNotIn(field, str(result))

        other = User.objects.create_user("other-owner@example.test")
        UserWorkspace.objects.create(owner=other, data={"modules": {"help": {"cases": [self.draft]}}})
        self.client.force_login(other)
        result = self.client.get(inbox_url).json()
        self.assertEqual(result["ownerId"], str(other.pk))
        self.assertEqual(result["cases"], [])
        self.assertEqual(result["submittedDraftIds"], [])

    def test_session_advertises_only_available_handoff(self):
        session_url = reverse("v2_session")
        self.assertTrue(self.client.get(session_url).json()["platform"]["canSubmitDraft"])
        guest = Client().get(session_url).json()["platform"]
        self.assertTrue(guest["personalIntakeOpen"])
        self.assertTrue(guest["testIntake"])
        self.assertFalse(guest["canSubmitDraft"])
        with override_settings(PORTAL_INTAKE_MODE="disabled"):
            guest = Client().get(session_url).json()["platform"]
            self.assertFalse(guest["personalIntakeOpen"])
            self.assertFalse(guest["testIntake"])
            self.assertFalse(self.client.get(session_url).json()["platform"]["canSubmitDraft"])
            self.assertRedirects(self.open_draft(), reverse("dashboard"))
        FeatureSetting.objects.update_or_create(key="personal.help", defaults={"mode": "off"})
        self.assertFalse(self.client.get(session_url).json()["platform"]["canSubmitDraft"])
        self.assertEqual(self.open_draft().status_code, 404)
