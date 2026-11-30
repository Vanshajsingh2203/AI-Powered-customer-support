import { useState } from 'react';
import { Eye, EyeOff, LogIn, Mail } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import { Field, Input } from '../components/ui/Field';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import styles from './Auth.module.css';

function LoginPage() {
  useDocumentTitle('Sign in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Unchanged sign-in behaviour: role-based destination, or the page the
  // user originally requested (state.from) when they were sent here.
  const handleSubmit = async (event) => {
    event.preventDefault();

    setError('');
    setSubmitting(true);

    try {
      const loggedInUser = await login({
        email,
        password,
      });

      // Redirect according to the user's role.
      const dashboardRoutes = {
        CUSTOMER: '/customer/dashboard',
        AGENT: '/agent/dashboard',
        ADMIN: '/admin/dashboard',
      };

      const destination = dashboardRoutes[loggedInUser.role] || '/';

      // Return to the originally requested page when possible.
      const requestedPath = location.state?.from?.pathname;

      navigate(requestedPath || destination, {
        replace: true,
      });
    } catch (err) {
      const message =
        err.response?.data?.detail ||
        'Login failed. Please check your credentials and try again.';

      setError(
        typeof message === 'string'
          ? message
          : 'Login failed. Please check your credentials.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className={styles.head}>
        <h1 className={styles.title}>Welcome back</h1>
        <p className={styles.subtitle}>Sign in to your SupportDesk account.</p>
      </div>

      {location.state?.from && !error && (
        <Alert tone="info" className={styles.alert}>Please sign in to continue to that page.</Alert>
      )}

      {error && (
        <Alert tone="danger" className={styles.alert}>{error}</Alert>
      )}

      <form onSubmit={handleSubmit} className={styles.form}>
        <Field id="login-email" label="Email address">
          <Input
            id="login-email"
            type="email"
            icon={Mail}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoComplete="email"
            autoFocus
            placeholder="you@example.com"
          />
        </Field>

        <Field id="login-password" label="Password">
          <Input
            id="login-password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            autoComplete="current-password"
            trailing={
              <Button
                variant="ghost"
                size="sm"
                iconOnly
                icon={showPassword ? EyeOff : Eye}
                label={showPassword ? 'Hide password' : 'Show password'}
                tooltipSide="bottom-end"
                onClick={() => setShowPassword((value) => !value)}
              />
            }
          />
        </Field>

        <Button type="submit" variant="primary" size="lg" fullWidth icon={LogIn} loading={submitting}>
          {submitting ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>

      <p className={styles.switch}>
        Don’t have an account? <Link to="/register">Create one</Link>
      </p>
      <p className={styles.back}>
        <Link to="/">← Back to home</Link>
      </p>
    </>
  );
}

export default LoginPage;
