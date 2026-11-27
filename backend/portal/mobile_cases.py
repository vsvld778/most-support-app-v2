from django.db.models import OuterRef, Subquery
from django.http import JsonResponse
from django.urls import reverse
from django.views.decorators.http import require_GET

from .case_drafts import submitted_draft_ids
from .models import CaseMessage, SupportCase
from .platform_controls import feature_modes, personal_intake_open
from .workspace_api import authenticated


def owner_cases(user):
    # Only the applicant and the fund can write to the applicant channel. Team
    # membership may change later, so classify the message when reading by its
    # audience and original author, not by the author's current admin rights.
    replies = CaseMessage.objects.filter(
        case_id=OuterRef("pk"), audience=CaseMessage.Audience.APPLICANT,
    ).exclude(author_id=user.pk).order_by("-created_at", "-pk")
    return SupportCase.objects.filter(owner=user).annotate(fund_reply_id=Subquery(replies.values("pk")[:1]))


def card(item):
    url = item.get_absolute_url()
    return {
        "id": str(item.public_id), "reference": item.reference, "title": item.title,
        "status": item.get_status_display(), "nextStep": item.next_step, "url": url,
        "hasFundReply": item.fund_reply_id is not None,
        "fundReplyUrl": f"{url}#message-{item.fund_reply_id}" if item.fund_reply_id is not None else "",
    }


@require_GET
@authenticated
def inbox(request):
    items = owner_cases(request.user).order_by("-updated_at", "-pk")[:60]
    creating = personal_intake_open(feature_modes(request.user))
    return JsonResponse({
        "ownerId": str(request.user.pk), "cases": [card(item) for item in items],
        "submittedDraftIds": submitted_draft_ids(request.user), "newUrl": reverse("case_create") if creating else "",
    })


@require_GET
@authenticated
def detail(request, public_id):
    item = owner_cases(request.user).filter(public_id=public_id).first()
    if item is None:
        return JsonResponse({"error": "not_found"}, status=404)
    items = item.messages.exclude(audience=CaseMessage.Audience.INTERNAL).select_related(
        "author", "case",
    ).order_by("-created_at", "-pk")[:60]
    return JsonResponse({**card(item), "messages": [
        {"author": msg.author_display, "body": msg.body, "createdAt": msg.created_at.isoformat()} for msg in items
    ]})
