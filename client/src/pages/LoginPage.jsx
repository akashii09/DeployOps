import { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../layouts/AuthLayout';
import { useAuth } from '../hooks/useAuth';
import { extractApiError } from '../utils/apiHelpers';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getSafeRedirectTarget(fromLocation) {
  const pathname = fromLocation?.pathname;
  if (
    typeof pathname !== 'string' ||
    !pathname.startsWith('/') ||
    pathname.startsWith('//') ||
    pathname === '/login' ||
    pathname === '/register'
  ) {
    return '/dashboard';
  }
  return `${pathname}${fromLocation.search || ''}${fromLocation.hash || ''}`;
}

function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const registrationMessage = location.state?.registrationSuccess || '';
  const initialEmail = location.state?.registeredEmail || '';
  const redirectTarget = getSafeRedirectTarget(location.state?.from);

  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  function validateForm() {
    const errors = {};
    const trimmedEmail = email.trim();

    if (!trimmedEmail) {
      errors.email = 'Email address is required.';
    } else if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = 'Please enter a valid email address.';
    }

    if (!password) {
      errors.password = 'Password is required.';
    }

    return errors;
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setFormError('');

    const validationErrors = validateForm();
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setFieldErrors({});
    setIsSubmitting(true);

    try {
      await login({ email, password });
      navigate(redirectTarget, { replace: true });
    } catch (error) {
      const parsed = extractApiError(
        error,
        'Unable to sign in. Please try again.'
      );
      if (Object.keys(parsed.fieldErrors).length > 0) {
        setFieldErrors(parsed.fieldErrors);
      }
      setFormError(parsed.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in to DeployOps"
      subtitle="Enter your workspace credentials to access deployments and incidents."
    >
      {registrationMessage && !formError && (
        <div className="alert alert-success" role="status">
          <CheckCircle2 size={18} aria-hidden="true" className="alert-icon" />
          <span>{registrationMessage}</span>
        </div>
      )}

      {formError && (
        <div className="alert alert-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" className="alert-icon" />
          <span>{formError}</span>
        </div>
      )}

      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        <div className="form-field">
          <label htmlFor="login-email" className="form-label">
            Email address
          </label>
          <input
            id="login-email"
            name="email"
            type="email"
            autoComplete="email"
            className={`form-input ${fieldErrors.email ? 'form-input-error' : ''}`}
            placeholder="you@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) {
                setFieldErrors((prev) => ({ ...prev, email: '' }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
            disabled={isSubmitting}
            required
          />
          {fieldErrors.email && (
            <p id="login-email-error" className="form-error">
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div className="form-field">
          <label htmlFor="login-password" className="form-label">
            Password
          </label>
          <input
            id="login-password"
            name="password"
            type="password"
            autoComplete="current-password"
            className={`form-input ${fieldErrors.password ? 'form-input-error' : ''}`}
            placeholder="Enter your password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password) {
                setFieldErrors((prev) => ({ ...prev, password: '' }));
              }
            }}
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={
              fieldErrors.password ? 'login-password-error' : undefined
            }
            disabled={isSubmitting}
            required
          />
          {fieldErrors.password && (
            <p id="login-password-error" className="form-error">
              {fieldErrors.password}
            </p>
          )}
        </div>

        <button
          type="submit"
          className="btn btn-primary btn-full"
          disabled={isSubmitting}
        >
          {isSubmitting ? (
            <>
              <Loader2 size={16} className="icon-spin" aria-hidden="true" />
              <span>Signing in...</span>
            </>
          ) : (
            <span>Sign in</span>
          )}
        </button>
      </form>

      <footer className="auth-footer">
        <span>Need an account?</span>{' '}
        <Link to="/register" className="auth-link">
          Create a viewer account
        </Link>
      </footer>
    </AuthLayout>
  );
}

export default LoginPage;
