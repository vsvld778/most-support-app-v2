from types import SimpleNamespace
from django.conf import settings
from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.views import LoginView, LogoutView
from django.core.exceptions import PermissionDenied
from django.db import transaction, connection
from django.db.models import Count, Q
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.csrf import csrf_failure
from django.views.decorators.http import require_GET, require_http_methods
from .access import approved_organizations, partner_cases
from .case_drafts import draft_submission_id, workspace_drafts
from .forms import CaseMessageForm, EmailAuthenticationForm, SignupForm, SupportCaseForm
from .models import CaseEvent, CaseMessage, SupportCase, User
from .platform_controls import feature_modes, personal_intake_open
from .ratelimit import allow_request, client_ip
from .staff_access import has_desk

class PortalLoginView(LoginView):
    authentication_form = EmailAuthenticationForm
    template_name = "registration/login.html"
    redirect_authenticated_user = True

    def get_default_redirect_url(self):
        if getattr(settings, "STAFF_SANDBOX", False):
            if has_desk(self.request.user):
                return reverse("staff_queue")
            if approved_organizations(self.request.user).exists():
                return reverse("partner_dashboard")
        return super().get_default_redirect_url()


def sandbox_csrf_failure(request, reason=""):
    if request.method != "POST" or request.path != reverse("login"):
        return csrf_failure(request, reason=reason)

    # Reject the submission and load a fresh form without replaying the credentials.
    query = {"retry": "1"}
    next_url = request.POST.get("next")
    destinations = {
        reverse("staff_queue"), reverse("partner_dashboard"), reverse("dashboard"), reverse("support_chat"),
        f"{settings.STAFF_BASE}/app/",
    }
    if next_url in destinations:
        query["next"] = next_url
    return HttpResponse(status=303, headers={"Location": reverse("login", query=query)})


class PortalLogoutView(LogoutView):
    http_method_names = ["post", "options"]

@require_GET
def home(request):
    return redirect("dashboard" if request.user.is_authenticated else "login")

@require_http_methods(["GET", "POST"])
def signup(request):
    destination = request.POST.get("next") if request.method == "POST" else request.GET.get("next")
    if destination not in {f'{getattr(settings, "STAFF_BASE", "")}/app/', reverse("case_create"), reverse("support_chat")}:
        destination = ""
    if request.user.is_authenticated:
        return redirect(destination or "dashboard")
    if settings.REGISTRATION_MODE == "closed":
        return render(request, "portal/registration_closed.html", status=403)
    form = SignupForm(request.POST or None)
    if request.method == "POST":
        if not allow_request("signup", client_ip(request), 8, 3600):
            form.add_error(None, "Слишком много попыток. Повторите позже.")
            return render(request, "registration/signup.html", {"form": form, "next": destination}, status=429)
        if form.is_valid():
            with transaction.atomic():
                user = form.save()
            login(request, user, backend="portal.auth.ThrottledEmailBackend")
            messages.success(request, "Кабинет создан. Email указан для связи; его подтверждение пока не выполнялось.")
            return redirect(destination or "dashboard")
    return render(request, "registration/signup.html", {"form": form, "next": destination})

@login_required
@require_GET
def dashboard(request):
    cases = SupportCase.objects.filter(owner=request.user)
    stats = cases.aggregate(total=Count("id"), active=Count("id", filter=~Q(status__in=["resolved", "closed"])),
        waiting=Count("id", filter=Q(status="waiting")), resolved=Count("id", filter=Q(status__in=["resolved", "closed"])))
    return render(request, "portal/dashboard.html", {"cases": cases[:100], "stats": stats})

def draft_case_initial(owner, draft_id):
    submission_id = draft_submission_id(owner, draft_id)
    if submission_id is None:
        raise Http404
    matches = [item for item in workspace_drafts(owner) if isinstance(item, dict) and item.get("id") == draft_id]
    if len(matches) != 1:
        raise Http404
    draft = matches[0]
    if not all(isinstance(draft.get(field), str) for field in ("title", "text")):
        raise Http404
    topics = {
        "Документы и пребывание": SupportCase.Category.DOCUMENTS,
        "Работа и зарплата": SupportCase.Category.EMPLOYMENT,
        "Переезд и адаптация": SupportCase.Category.PREARRIVAL,
        "Жильё": SupportCase.Category.ADAPTATION,
        "Семья и дети": SupportCase.Category.ADAPTATION,
        "Обучение": SupportCase.Category.ADAPTATION,
    }
    topic = draft.get("topic")
    return {
        "title": draft["title"], "description": draft["text"],
        "category": topics.get(topic, SupportCase.Category.OTHER) if isinstance(topic, str) else SupportCase.Category.OTHER,
        "draft_topic": topic if isinstance(topic, str) else "",
        "submission_id": submission_id,
    }


@login_required
@require_http_methods(["GET", "POST"])
def case_create(request):
    modes = feature_modes(request.user)
    if not personal_intake_open(modes):
        messages.info(request, "Приём обращений ещё не открыт.")
        return redirect("dashboard")
    initial = {"preferred_language": request.user.preferred_language}
    from_draft = request.method == "GET" and "draft" in request.GET
    if from_draft:
        if modes["personal.help"] != "on":
            raise Http404
        initial.update(draft_case_initial(request.user, request.GET["draft"]))
        previous = SupportCase.objects.filter(owner=request.user, submission_id=initial["submission_id"]).first()
        if previous:
            return redirect(previous)
    form = SupportCaseForm(request.POST if request.method == "POST" else None, initial=initial)
    status = 200
    if request.method == "POST":
        valid = form.is_valid()
        submission_id = form.cleaned_data.get("submission_id")
        with transaction.atomic():
            if valid and submission_id:
                # Concurrent retries must observe the first committed case before consuming quota.
                User.objects.select_for_update().only("pk").get(pk=request.user.pk)
                previous = SupportCase.objects.filter(owner=request.user, submission_id=submission_id).first()
                if previous:
                    messages.info(request, "Эта форма уже отправлена. Открыто ваше первоначальное обращение.")
                    return redirect(previous)
            if not allow_request("case-create", str(request.user.pk), 8, 3600):
                form.add_error(None, "Слишком много обращений за короткое время. Повторите позже.")
                status = 429
            elif valid:
                case = form.save(commit=False)
                case.owner = request.user
                case.submission_id = submission_id
                case.is_test = settings.PORTAL_INTAKE_MODE == "test"
                case.policy_version = "synthetic-test" if case.is_test else settings.PORTAL_POLICY_VERSION
                case.consented_at = timezone.now()
                case.save()
                CaseEvent.objects.create(case=case, actor=request.user, event_type="created", detail={"test": case.is_test})
                messages.success(request, "Тестовое обращение сохранено." if case.is_test else "Обращение сохранено. Его номер доступен в кабинете.")
                return redirect(case)
        if "submission_id" in form.errors:
            form.add_error(None, "Не удалось распознать форму. Откройте новую форму обращения и повторите отправку.")
    return render(request, "portal/case_form.html", {
        "form": form, "from_draft": from_draft, "draft_topic": initial.get("draft_topic", ""),
    }, status=status)

def add_message(request, case, audience, form):
    if settings.PORTAL_INTAKE_MODE == "disabled" or feature_modes(request.user)["intake.personal"] not in {"on", "pause"}:
        form.add_error(None, "Приём сообщений сейчас приостановлен.")
        return False
    if case.status in {SupportCase.Status.RESOLVED, SupportCase.Status.CLOSED}:
        form.add_error(None, "Переписка по завершённому обращению закрыта.")
        return False
    if not allow_request("case-message", str(request.user.pk), 30, 600):
        form.add_error(None, "Слишком много сообщений. Повторите позже.")
        return False
    if form.is_valid():
        with transaction.atomic():
            message = form.save(commit=False)
            message.case = case
            message.author = request.user
            message.audience = audience
            if audience == CaseMessage.Audience.PARTNER:
                message.partner_organization = case.partner_organization
            message.save()
            SupportCase.objects.filter(pk=case.pk).update(updated_at=timezone.now())
            CaseEvent.objects.create(case=case, actor=request.user, event_type="message_added", detail={"audience": audience})
        messages.success(request, "Сообщение сохранено.")
        return True
    return False

@login_required
@require_http_methods(["GET", "POST"])
def case_detail(request, public_id):
    # Staff use the audited admin. An ordinary cabinet always shows its owner's cases only.
    case = get_object_or_404(SupportCase, public_id=public_id, owner=request.user)
    form = CaseMessageForm(request.POST or None)
    if request.method == "POST" and add_message(request, case, CaseMessage.Audience.APPLICANT, form):
        return redirect(case)
    thread = case.messages.exclude(audience=CaseMessage.Audience.INTERNAL).select_related("author")
    return render(request, "portal/case_detail.html", {"case": case, "case_messages": thread, "form": form})

def partner_case_presentation(case):
    # Do not pass the ORM object into partner templates: it could expose private fields.
    return SimpleNamespace(reference=case.reference, public_id=case.public_id, status=case.status,
        get_status_display=case.get_status_display(), partner_summary=case.partner_summary,
        partner_next_step=case.partner_next_step, updated_at=case.updated_at, is_test=case.is_test,
        get_absolute_url=reverse("partner_case_detail", kwargs={"public_id": case.public_id}))

@login_required
@require_GET
def partner_dashboard(request):
    organizations = approved_organizations(request.user)
    cases = [partner_case_presentation(case) for case in partner_cases(request.user)[:100]]
    return render(request, "portal/partner_dashboard.html", {"organizations": organizations, "cases": cases})

@login_required
@require_http_methods(["GET", "POST"])
def partner_case_detail(request, public_id):
    case = get_object_or_404(partner_cases(request.user), public_id=public_id)
    if request.method == "POST" and not case.partner_organization.memberships.filter(
            user=request.user, is_active=True, role__in=["manager", "editor"]).exists():
        raise PermissionDenied
    form = CaseMessageForm(request.POST or None)
    if request.method == "POST" and add_message(request, case, CaseMessage.Audience.PARTNER, form):
        return redirect("partner_case_detail", public_id=case.public_id)
    thread = [SimpleNamespace(body=message.body, author_display=message.author_display,
        audience=message.audience, created_at=message.created_at, is_own=message.author_id == request.user.pk)
        for message in case.messages.filter(audience=CaseMessage.Audience.PARTNER,
            partner_organization=case.partner_organization).select_related("author")]
    return render(request, "portal/partner_case_detail.html", {"case": partner_case_presentation(case), "case_messages": thread, "form": form})

@require_GET
def healthz(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except Exception:
        return JsonResponse({"status": "unavailable"}, status=503)
    return JsonResponse({"status": "ok"})
