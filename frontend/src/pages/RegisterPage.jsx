import { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Mail, UserRound, UserPlus } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';

import Alert from '../components/ui/Alert';
import Button from '../components/ui/Button';
import { Field, Input } from '../components/ui/Field';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { describedBy } from '../lib/fieldAria';
import { cx } from '../lib/cx';
import styles from './Auth.module.css';

// Limits match the backend UserRegister schema.
const NAME_MIN = 2;
const NAME_MAX = 40;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

function RegisterPage() {
  useDocumentTitle('Create account');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { register } = useAuth();
  const navigate = useNavigate();

  const passwordLongEnough = password.length >= PASSWORD_MIN;
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;

  const handleSubmit = async (event) => {
    event.preventDefault();

    setError('');
    setSuccess('');

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);

    try {
      await register({
        full_name: fullName,
        email,
        password,
      });

      setSuccess('Account created successfully! Redirecting to login...');

      setTimeout(() => {
        navigate('/login', { replace: true });
      }, 1500);
    } catch (err) {
      const detail = err.response?.data?.detail;
      // Validation errors arrive as a list; show their messages.
      const message = Array.isArray(detail)
        ? detail.map((item) => item.msg).join('. ')
        : detail || 'Registration failed. Please try again.';

      setError(
        typeof message === 'string'
          ? message
          : 'Registration failed. Please check your information.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <div className={styles.head}>
        <h1 className={styles.title}>Create your account</h1>
        <p className={styles.subtitle}>Get help from our team and track every request in one place.</p>
      </div>

      {error && <Alert tone="danger" className={styles.alert}>{error}</Alert>}
      {success && <Alert tone="success" className={styles.alert} role="status">{success}</Alert>}

      <form onSubmit={handleSubmit} className={styles.form}>
        <Field id="register-name" label="Full name">
          <Input
            id="register-name"
            icon={UserRound}
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            required
            minLength={NAME_MIN}
            maxLength={NAME_MAX}
            autoComplete="name"
            autoFocus
            disabled={Boolean(success)}
          />
        </Field>

        <Field id="register-email" label="Email address">
          <Input
            id="register-email"
            type="email"
            icon={Mail}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoComplete="email"
            placeholder="you@example.com"
            disabled={Boolean(success)}
          />
        </Field>

        <Field id="register-password" label="Password" hint={`At least ${PASSWORD_MIN} characters`}>
          <Input
            id="register-password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={PASSWORD_MIN}
            maxLength={PASSWORD_MAX}
            autoComplete="new-password"
            disabled={Boolean(success)}
            {...describedBy('register-password', { hint: true })}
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

        <Field id="register-confirm" label="Confirm password">
          <Input
            id="register-confirm"
            type={showPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            required
            autoComplete="new-password"
            disabled={Boolean(success)}
          />
        </Field>

        <ul className={styles.checks} aria-label="Password requirements">
          <li className={cx(passwordLongEnough && styles.checkOk)}>
            <CheckCircle2 size={14} aria-hidden="true" />
            {PASSWORD_MIN}+ characters
          </li>
          <li className={cx(passwordsMatch && styles.checkOk)}>
            <CheckCircle2 size={14} aria-hidden="true" />
            Passwords match
          </li>
        </ul>

        <Button type="submit" variant="primary" size="lg" fullWidth icon={UserPlus} loading={submitting} disabled={Boolean(success)}>
          {submitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>

      <p className={styles.switch}>
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
      <p className={styles.back}>
        <Link to="/">← Back to home</Link>
      </p>
    </>
  );
}

export default RegisterPage;
