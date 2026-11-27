"""Private, same-origin conversations between an applicant and the fund's operators."""
from uuid import UUID, uuid4

from django.conf import settings
from django.contrib.auth.views import redirect_to_login
from django.core.paginator import Paginator
from django.db import transaction
from django.http import HttpResponseBadRequest, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_GET, require_http_methods

from .models import SupportChat, SupportChatMessage, User
from .platform_controls import feature_modes, personal_intake_open
from .ratelimit import allow_request
from .staff_access import chat_operators, has_chat_desk

BATCH = 50


def json_requested(request):
    return "application/json" in request.headers.get("Accept", "")


def check_access(request, staff=False):
    if not request.user.is_authenticated:
        if json_requested(request) or request.GET.get("fragment") == "list":
            return JsonResponse({"error": "login_required"}, status=401)
        return redirect_to_login(request.get_full_path(), reverse("login"))
    if not request.user.is_active or (staff and not has_chat_desk(request.user)):
        if json_requested(request):
            return JsonResponse({"error": "access_denied"}, status=403)
        return render(request, "403.html", status=403)
    return None


def current_chat(owner):
    chats = SupportChat.objects.filter(owner=owner)
    if settings.PORTAL_INTAKE_MODE == "disabled":
        return chats.order_by("is_test", "-updated_at").first()
    return chats.filter(is_test=settings.PORTAL_INTAKE_MODE == "test").first()


def policy_version():
    return "synthetic-test" if settings.PORTAL_INTAKE_MODE == "test" else settings.PORTAL_POLICY_VERSION


def unavailable_reason(owner, chat):
    if not personal_intake_open(feature_modes(owner)):
        return "Приём сообщений сейчас закрыт."
    if chat and chat.is_test != (settings.PORTAL_INTAKE_MODE == "test"):
        return "Этот диалог доступен только для чтения."
    if not chat_operators().exists():
        return "Фонд пока не назначил сотрудника для приёма сообщений."
    return ""


def read_messages(chat, after=None, before=None):
    if chat is None:
        return [], False
    items = chat.messages.all()
    if before is not None:
        items = items.filter(pk__lt=before)
    if after is not None:
        items = items.filter(pk__gt=after).order_by("pk")
    else:
        items = items.order_by("-pk")
    rows = list(items.values("id", "body", "created_at", "from_staff")[:BATCH + 1])
    has_more = len(rows) > BATCH
    rows = rows[:BATCH]
    if after is None:
        rows.reverse()
    return rows, has_more


def cursor(request, name):
    value = request.GET.get(name)
    if value is None:
        return None
    if len(value) > 19 or not value.isascii() or not value.isdecimal() or int(value) > 2**63 - 1:
        raise ValueError
    return int(value)


@transaction.atomic
def send(request, owner, chat, staff):
    actor = request.user
    if request.POST.get("actor_id") != str(actor.pk):
        return "Аккаунт изменился. Откройте чат заново.", 409
    body = request.POST.get("body", "").strip()
    if not body or len(body) > 2000 or "\x00" in body:
        return "Введите сообщение длиной от 1 до 2000 символов.", 400
    try:
        submission = UUID(request.POST.get("submission_id", ""))
    except (ValueError, TypeError):
        return "Откройте форму заново и повторите отправку.", 400

    # Lock even when the first message has not created a conversation yet.
    # This serialises retries, thread creation and message cursor order.
    User.objects.select_for_update().only("pk").get(pk=owner.pk)
    chat = SupportChat.objects.get(pk=chat.pk) if staff else current_chat(owner)
    if chat:
        prior = chat.messages.filter(author=actor, submission_id=submission).first()
        if prior:
            if prior.body == body and prior.from_staff == staff:
                return "", 200
            return "Эта форма уже отправлена. Обновите чат перед новым сообщением.", 409
    reason = unavailable_reason(owner, chat)
    if reason:
        return reason, 403
    version = policy_version()
    needs_consent = chat is None or chat.policy_version != version
    if needs_consent and (staff or request.POST.get("consent") != "on"):
        return "Подтвердите условия перед отправкой сообщения.", 400
    if not allow_request("support-chat-message", str(actor.pk), 30, 600):
        return "Слишком много сообщений. Попробуйте позже.", 429

    now = timezone.now()
    if chat is None:
        chat = SupportChat.objects.create(owner=owner, is_test=settings.PORTAL_INTAKE_MODE == "test",
            consented_at=now, policy_version=version, updated_at=now)
    chat.messages.create(author=actor, from_staff=staff, submission_id=submission, body=body)
    chat.updated_at = now
    chat.awaiting_reply = not staff
    fields = ["updated_at", "awaiting_reply"]
    if needs_consent:
        chat.consented_at = now
        chat.policy_version = version
        fields += ["consented_at", "policy_version"]
    chat.save(update_fields=fields)
    return "", 201


def conversation(request, owner, chat, staff):
    url = reverse("staff_chat_detail", args=[chat.public_id]) if staff else reverse("support_chat")
    status, error = 200, ""
    if request.method == "POST":
        error, status = send(request, owner, chat, staff)
        if not error:
            return redirect(url)
        if json_requested(request):
            return JsonResponse({"error": error}, status=status)
    try:
        after, before = cursor(request, "after"), cursor(request, "before")
        if after is not None and before is not None:
            raise ValueError
    except ValueError:
        return HttpResponseBadRequest()
    rows, has_more = read_messages(chat, after, before)
    reason = unavailable_reason(owner, chat)
    needs_consent = chat is None or chat.policy_version != policy_version()
    if staff and needs_consent and not reason:
        reason = "Ожидаем подтверждения условий от заявителя."
    state = {"actor_id": str(request.user.pk), "chat_messages": rows, "can_send": not reason,
             "closed_reason": reason, "needs_consent": needs_consent and not staff, "has_more": has_more}
    if json_requested(request):
        return JsonResponse(state)
    return render(request, "support/staff_chat.html" if staff else "support/user_chat.html", {
        **state, "chat": chat, "messages_url": url, "submission_id": request.POST.get("submission_id") or uuid4(),
        "error": error, "body": request.POST.get("body", ""), "historical_page": before is not None,
        "previous_url": f"{url}?before={rows[0]['id']}" if rows and has_more and after is None else "",
    }, status=status)


@never_cache
@require_http_methods(["GET", "POST"])
def applicant_chat(request):
    denied = check_access(request)
    if denied is not None:
        return denied
    return conversation(request, request.user, current_chat(request.user), staff=False)


@never_cache
@require_http_methods(["GET", "POST"])
def staff_chat(request, public_id):
    denied = check_access(request, staff=True)
    if denied is not None:
        return denied
    chat = get_object_or_404(SupportChat.objects.select_related("owner"), public_id=public_id)
    return conversation(request, chat.owner, chat, staff=True)


@never_cache
@require_GET
def staff_queue(request):
    denied = check_access(request, staff=True)
    if denied is not None:
        return denied
    chats = SupportChat.objects.select_related("owner")
    if settings.PORTAL_INTAKE_MODE != "disabled":
        chats = chats.filter(is_test=settings.PORTAL_INTAKE_MODE == "test")
    chats = chats.order_by("-awaiting_reply", "-updated_at", "-pk")
    page = Paginator(chats, BATCH).get_page(request.GET.get("page"))
    template = "support/_inbox_list.html" if request.GET.get("fragment") == "list" else "support/inbox.html"
    return render(request, template, {"chats": page, "actor_id": str(request.user.pk)})
