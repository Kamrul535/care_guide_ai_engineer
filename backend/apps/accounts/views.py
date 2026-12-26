from decimal import Decimal
from django.db import transaction
from django.utils.text import slugify
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from apps.accounts.models import User
from apps.audit.models import AuditLog
from apps.organizations.models import Organization


class RegisterSerializer(serializers.Serializer):
    email = serializers.EmailField()
    password = serializers.CharField(min_length=8, write_only=True)
    full_name = serializers.CharField(max_length=150)
    organization_name = serializers.CharField(max_length=150)


class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = ["id", "organization_id", "email", "full_name", "role"]


class RegisterView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        serializer = RegisterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        if User.objects.filter(email__iexact=data["email"]).exists():
            return Response({"detail": "Email already registered."}, status=status.HTTP_409_CONFLICT)

        with transaction.atomic():
            base_slug = slugify(data["organization_name"]) or "org"
            slug = base_slug
            counter = 1
            while Organization.objects.filter(slug=slug).exists():
                slug = f"{base_slug}-{counter}"
                counter += 1
            org = Organization.objects.create(name=data["organization_name"], slug=slug)
            user = User.objects.create_user(
                email=data["email"],
                password=data["password"],
                full_name=data["full_name"],
                organization=org,
                role="admin",
            )
            AuditLog.objects.create(
                organization=org, user=user, action="USER_REGISTERED", target_type="user", target_id=str(user.id)
            )
        refresh = RefreshToken.for_user(user)
        return Response(
            {"user": UserSerializer(user).data, "access": str(refresh.access_token), "refresh": str(refresh)},
            status=status.HTTP_201_CREATED,
        )


class LoginView(TokenObtainPairView):
    permission_classes = [AllowAny]


class RefreshView(TokenRefreshView):
    permission_classes = [AllowAny]


class LogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        token_str = request.data.get("refresh")
        if token_str:
            try:
                RefreshToken(token_str).blacklist()
            except Exception:
                pass
        return Response({"detail": "Logged out."})


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        org = request.user.organization
        return Response(
            {
                "user": UserSerializer(request.user).data,
                "organization": {
                    "id": str(org.id),
                    "name": org.name,
                    "slug": org.slug,
                    "rounding_tolerance": str(org.rounding_tolerance),
                    "missing_customer_severity": org.missing_customer_severity,
                    "max_upload_mb": org.max_upload_mb,
                    "pdf_batch_size": org.pdf_batch_size,
                },
            }
        )


class OrganizationSettingsSerializer(serializers.Serializer):
    rounding_tolerance = serializers.DecimalField(
        max_digits=8, decimal_places=2, min_value=Decimal("0"), required=False
    )
    missing_customer_severity = serializers.ChoiceField(choices=["error", "warning"], required=False)
    max_upload_mb = serializers.IntegerField(min_value=1, max_value=500, required=False)
    pdf_batch_size = serializers.IntegerField(min_value=1, max_value=200, required=False)


class OrganizationSettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        org = request.user.organization
        return Response(
            {
                "id": str(org.id),
                "name": org.name,
                "rounding_tolerance": str(org.rounding_tolerance),
                "missing_customer_severity": org.missing_customer_severity,
                "max_upload_mb": org.max_upload_mb,
                "pdf_batch_size": org.pdf_batch_size,
            }
        )

    def patch(self, request):
        org = request.user.organization
        serializer = OrganizationSettingsSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        updates = serializer.validated_data
        changed = {}
        for field, value in updates.items():
            old_val = getattr(org, field)
            if str(old_val) != str(value):
                changed[field] = {"old": str(old_val), "new": str(value)}
                setattr(org, field, value)
        if changed:
            org.save()
            AuditLog.objects.create(
                organization=org,
                user=request.user,
                action="ORGANIZATION_SETTINGS_UPDATED",
                target_type="organization",
                target_id=str(org.id),
                details=changed,
            )
        return Response(
            {
                "id": str(org.id),
                "name": org.name,
                "rounding_tolerance": str(org.rounding_tolerance),
                "missing_customer_severity": org.missing_customer_severity,
                "max_upload_mb": org.max_upload_mb,
                "pdf_batch_size": org.pdf_batch_size,
            }
        )

