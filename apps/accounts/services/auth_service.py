import logging
from datetime import timedelta
from typing import Any

from django.conf import settings
from django.contrib.auth import authenticate
from django.db import transaction
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.dal.user_dal import UserDAL
from apps.accounts.models.custom_user import CustomUser
from apps.shared.exceptions.user_exceptions import UserAuthenticationError
from apps.shared.exceptions.user_exceptions import UserCreationError
from apps.shared.exceptions.user_exceptions import UserValidationError

logger = logging.getLogger(__name__)


class AuthService:
    """Authentication and JWT token management service"""

    def __init__(self, user_dal: UserDAL | None = None):
        self.user_dal = user_dal or UserDAL()

    def authenticate_user(self, email: str, password: str) -> dict[str, Any]:
        """Authenticate user and return tokens with user data"""
        try:
            user = authenticate(email=email, password=password)
            if not user:
                msg = 'Invalid credentials'
                raise UserAuthenticationError(msg)

            if not user.is_active:
                msg = 'User account is disabled'
                raise UserAuthenticationError(msg)

            if not user.is_registered:
                msg = 'Guest users cannot login with credentials'
                raise UserAuthenticationError(msg)

            refresh = RefreshToken.for_user(user)

            logger.info(f'Successful authentication for user: {email}')

            return {
                'user': user,
                'tokens': {
                    'access': str(refresh.access_token),
                    'refresh': str(refresh),
                },
            }

        except Exception as e:
            logger.exception(f'Authentication error for {email}: {e}')
            raise UserAuthenticationError(str(e))

    def refresh_token(self, refresh_token: str) -> dict[str, str]:
        """Refresh access token"""
        try:
            refresh = RefreshToken(refresh_token)
            return {
                'access': str(refresh.access_token),
                'refresh': str(refresh),
            }
        except Exception as e:
            logger.exception(f'Token refresh error: {e}')
            msg = 'Invalid refresh token'
            raise UserAuthenticationError(msg)

    def logout_user(self, refresh_token: str) -> bool:
        """Logout user by blacklisting refresh token"""
        try:
            refresh = RefreshToken(refresh_token)
            refresh.blacklist()
            logger.info('User logged out successfully')
            return True
        except Exception as e:
            logger.exception(f'Logout error: {e}')
            return False

    @transaction.atomic
    def register_user(self, email: str, password: str, first_name: str = '', last_name: str = '') -> dict[str, Any]:
        """Register new user and return tokens"""
        email = email.strip().lower()
        try:
            if self.user_dal.email_exists(email):
                msg = 'User with this email already exists'
                raise UserValidationError(msg)

            user = self.user_dal.create_registered_user(
                email=email,
                password=password,
                first_name=first_name,
                last_name=last_name,
            )

            refresh = RefreshToken.for_user(user)

            logger.info(f'Registered new user: {email}')

            return {
                'user': user,
                'tokens': {
                    'access': str(refresh.access_token),
                    'refresh': str(refresh),
                },
            }

        except Exception as e:
            logger.exception(f'Registration error: {e}')
            raise UserCreationError(str(e))

    @transaction.atomic
    def change_password(self, user: CustomUser, old_password: str, new_password: str) -> dict[str, str]:
        """Change password, revoke existing refresh tokens, return a fresh pair."""
        try:
            if not user.is_registered:
                msg = 'Only registered users can change passwords'
                raise UserValidationError(msg)

            if not user.check_password(old_password):
                msg = 'Current password is incorrect'
                raise UserValidationError(msg)

            user.set_password(new_password)
            user.password_changed_at = timezone.now()
            user.save(update_fields=['password', 'password_changed_at'])
            self.user_dal.blacklist_outstanding_tokens(user)

            refresh = RefreshToken.for_user(user)
            logger.info(f'Password changed for user {user.email}')
            return {'access': str(refresh.access_token), 'refresh': str(refresh)}

        except Exception as e:
            logger.exception(f'Password change error for user {user.id}: {e}')
            raise UserValidationError(str(e))

    @staticmethod
    def issue_tokens_for_user(user: CustomUser) -> dict[str, str]:
        refresh = RefreshToken.for_user(user)
        return {'access': str(refresh.access_token), 'refresh': str(refresh)}

    def is_refresh_token_stale(self, refresh: RefreshToken) -> bool:
        """True if the user is gone/inactive, an anonymous guest past its session cap,
        or the token predates the last password change."""
        user = self.user_dal.get_by_id(refresh.get('user_id'))
        if user is None or not user.is_active:
            return True
        if user.is_anonymous_guest:
            max_days = int(getattr(settings, 'GUEST_SESSION_MAX_DAYS', 30))
            if timezone.now() >= user.date_joined + timedelta(days=max_days):
                return True
        if user.password_changed_at is None:
            return False
        issued_at = refresh.get('iat')
        # iat has 1s resolution; compare at the same resolution.
        return issued_at is None or int(issued_at) < int(user.password_changed_at.timestamp())

    def get_login_methods(self, email: str) -> dict[str, Any]:
        """Return available sign-in methods for an email.

        Always returns an identical response shape for known and unknown
        emails to avoid enumeration. Passwordless is universally available
        (any valid email may request a code); password is only true for
        users who have actually set one.
        """
        normalized = (email or '').lower().strip()
        info = self.user_dal.get_login_capabilities(normalized)
        if info is None:
            return {
                'password': False,
                'passwordless': True,
                'preferred': CustomUser.LoginMethod.PASSWORDLESS,
            }
        return {
            'password': bool(info['has_password']),
            'passwordless': True,
            'preferred': info['preferred'],
        }

    def get_user_from_token(self, token: str) -> CustomUser | None:
        """Get user from JWT token"""
        try:
            refresh = RefreshToken(token)
            user_id = refresh.get('user_id')
            if user_id:
                return self.user_dal.get_by_id(user_id)
            return None
        except Exception as e:
            logger.exception(f'Token validation error: {e}')
            return None
