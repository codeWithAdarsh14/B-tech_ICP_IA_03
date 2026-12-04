const PUBLIC_AUTH_ERRORS = {
  EMAIL_IN_USE: 'An account with this email already exists. Sign in instead.',
  USERNAME_TAKEN: 'That username is already taken.',
  ROLE_REGISTRATION_FORBIDDEN: 'Registration cannot assign administrator access.',
  GUEST_ALREADY_UPGRADED: 'This guest session has already been upgraded.',
};

export function getAuthErrorMessage(error, action = 'authentication') {
  if (error?.code && PUBLIC_AUTH_ERRORS[error.code]) {
    return PUBLIC_AUTH_ERRORS[error.code];
  }

  if (error?.code === 'DATABASE_UNAVAILABLE' || error?.status === 503) {
    return 'The authentication database is temporarily unavailable. Please try again shortly.';
  }

  if (error?.status === 400 && error?.code === 'VALIDATION_ERROR' && error.message) {
    return error.message;
  }

  if (error?.status === 401) {
    return 'The supplied credentials could not be verified.';
  }

  if (error?.status === 403) {
    return 'This action is not permitted for this account.';
  }

  if (error?.status === 409) {
    return 'This account conflicts with an existing record.';
  }

  if (error?.status === 404) {
    return 'The authentication service route is unavailable. The backend may need to be deployed again.';
  }

  if (error?.status >= 500) {
    return 'The authentication service encountered a server error. Please try again shortly.';
  }

  if (!error?.status) {
    return action === 'register'
      ? 'Cannot reach the registration service. Check your connection or server CORS configuration, then try again.'
      : 'Cannot reach the authentication service. Check your connection or server CORS configuration, then try again.';
  }

  return 'The authentication request could not be completed. Please check your details.';
}
