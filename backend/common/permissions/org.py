from rest_framework.permissions import BasePermission


class IsOrganizationMember(BasePermission):
    """Enforces strict organization-level data isolation across all tenant resources."""

    def has_object_permission(self, request, view, obj):
        user_org = getattr(request.user, "organization_id", None)
        obj_org = getattr(obj, "organization_id", None)
        if obj_org is None and hasattr(obj, "document"):
            obj_org = getattr(obj.document, "organization_id", None)
        return user_org is not None and user_org == obj_org


class IsOrganizationAdmin(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role in ("admin", "owner"))
