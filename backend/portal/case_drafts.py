import re
import uuid

from .models import SupportCase, UserWorkspace


def workspace_drafts(owner):
    drafts = UserWorkspace.objects.filter(owner=owner).values_list("data__modules__help__cases", flat=True).first()
    return drafts if isinstance(drafts, list) else []


def draft_submission_id(owner, draft_id):
    if not isinstance(draft_id, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{0,79}", draft_id):
        return None
    return uuid.uuid5(uuid.NAMESPACE_URL, f"urn:most-support:case-draft:{owner.pk}:{draft_id}")


def submitted_draft_ids(owner):
    by_submission = {}
    for draft in workspace_drafts(owner):
        if isinstance(draft, dict):
            draft_id = draft.get("id")
            submission_id = draft_submission_id(owner, draft_id)
            if submission_id is not None:
                by_submission[submission_id] = draft_id
    saved = SupportCase.objects.filter(owner=owner, submission_id__in=by_submission).values_list("submission_id", flat=True)
    return [by_submission[key] for key in saved]
