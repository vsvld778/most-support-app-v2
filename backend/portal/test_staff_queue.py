import re
from datetime import timedelta
from html import unescape
from urllib.parse import parse_qs, urlsplit

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from .models import Organization, SupportCase, User
from .organization_models import OrganizationRequest
from .staff_models import StaffAssignment, StaffMembership, StaffTeam


class StaffQueuePaginationTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.owner = User.objects.create_user(email="queue-owner@example.test")
        cls.worker = User.objects.create_user(email="queue-worker@example.test")
        fund, _ = StaffTeam.objects.get_or_create(slug="fund", defaults={"name": "Приём фонда"})
        StaffMembership.objects.create(team=fund, user=cls.worker, role=StaffMembership.Role.COORDINATOR)
        org = Organization.objects.create(name="Учебный центр")
        cls.personal = SupportCase.objects.bulk_create([
            SupportCase(owner=cls.owner, title=f"Личный вопрос {n}", category="other", description="Учебный пример")
            for n in range(61)
        ])
        cls.requests = OrganizationRequest.objects.bulk_create([
            OrganizationRequest(organization=org, created_by=cls.owner, title=f"Вопрос & ответ {n}",
                                category="other", body="Учебный пример")
            for n in range(61)
        ])
        # Deliberately tie times across both tables and place one organization first.
        moment = timezone.now()
        SupportCase.objects.update(updated_at=moment)
        OrganizationRequest.objects.update(updated_at=moment)
        OrganizationRequest.objects.filter(pk=cls.requests[0].pk).update(updated_at=moment + timedelta(minutes=1))

    def setUp(self):
        self.url = reverse("staff_queue")
        self.client.force_login(self.worker)

    def test_global_order_across_three_pages_including_timestamp_ties(self):
        actual = []
        for number, count in [(1, 60), (2, 60), (3, 2)]:
            response = self.client.get(self.url, {"page": number})
            self.assertEqual(len(response.context["items"]), count)
            actual.extend(item.reference for item in response.context["items"])
            self.assertContains(response, f'aria-label="Страница {number}"')
        expected = [self.requests[0], *reversed(self.personal), *reversed(self.requests[1:])]
        self.assertEqual(actual, [item.reference for item in expected])
        self.assertContains(response, 'rel="prev"')
        self.assertNotContains(response, 'rel="next"')

    def test_next_link_preserves_filter_and_returns_61st_matching_card(self):
        filters = {"view": "unassigned", "q": "Вопрос & ответ", "kind": "org"}
        first = self.client.get(self.url, filters)
        href = re.search(r'rel="next" href="([^"]+)"', first.content.decode()).group(1)
        query = unescape(href)
        self.assertEqual(parse_qs(urlsplit(query).query), {k: [v] for k, v in {**filters, "page": "2"}.items()})
        second = self.client.get(self.url + query)
        last = self.requests[1]
        self.assertEqual(second.context["items"], [last])
        self.assertContains(second, reverse("staff_case", args=["org", last.public_id]))

    def test_hidden_and_closed_records_do_not_count_and_empty_pages_recover(self):
        team = StaffTeam.objects.create(slug="queue-other", name="Другая команда")
        StaffAssignment.objects.create(team=team, case=self.personal[0])
        one_full_page = self.client.get(self.url, {"kind": "mp"})
        self.assertEqual(len(one_full_page.context["items"]), 60)
        self.assertNotContains(one_full_page, 'rel="next"')
        SupportCase.objects.filter(pk=self.personal[1].pk).update(status="closed")
        response = self.client.get(self.url, {"page": 2, "kind": "mp"})
        self.assertEqual(response.context["page"].number, 1)
        self.assertEqual(len(response.context["items"]), 59)
        self.assertNotIn(self.personal[0], response.context["items"])
        self.assertNotIn(self.personal[1], response.context["items"])
        self.assertNotContains(response, 'aria-label="Страницы очереди"')
        closed = self.client.get(self.url, {"view": "closed", "kind": "mp", "page": "oops"})
        self.assertEqual(closed.context["items"], [self.personal[1]])
        empty = self.client.get(self.url, {"page": 2, "q": self.personal[0].reference})
        self.assertContains(empty, "В этой очереди пока пусто")
        self.assertEqual(empty.context["page"].paginator.count, 0)
        self.client.force_login(self.owner)
        self.assertEqual(self.client.get(self.url, {"page": 2}).status_code, 403)
