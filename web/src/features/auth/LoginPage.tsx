import { type FormEvent, useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { api } from '../../app/api';
import { errorMessage } from '../../app/errors';
import type { AppDispatch, RootState } from '../../app/store';
import { Button, Card, Field, InlineError, Input } from '../../components/ui';
import { loadSession, useLoginMutation, useRegisterMutation } from './authApi';

const MIN_PASSWORD = 10;

export function LoginPage() {
  const dispatch = useDispatch<AppDispatch>();
  const { expired, ownerSetupPending, registrationOpen } = useSelector((state: RootState) => state.auth);

  // Shown whenever a session ends, after every other screen is gone: forget
  // everything that was loaded for the previous user.
  useEffect(() => {
    dispatch(api.util.resetApiState());
  }, [dispatch]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-base font-bold text-white">S</div>
          <span className="text-lg font-semibold tracking-tight text-slate-900">SwipeSmart</span>
        </div>
        <Card className="p-5">
          {ownerSetupPending ? <OwnerSetupNotice onRetry={() => void loadSession(dispatch)} /> : <CredentialsForm expired={expired} registrationOpen={registrationOpen} />}
        </Card>
      </div>
    </main>
  );
}

function OwnerSetupNotice({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex flex-col gap-3 text-sm text-slate-600">
      <h1 className="text-lg font-semibold text-slate-900">Finish setting up</h1>
      <p>This app already has data in it. Its owner must claim that data before anyone can log in.</p>
      <p>
        On the computer that runs the app, open a terminal in the <strong className="font-medium text-slate-800">api</strong> folder and run:
      </p>
      <code className="rounded-lg bg-slate-100 px-3 py-2 text-slate-800">npm run claim-owner</code>
      <Button variant="primary" onClick={onRetry}>
        I have done this
      </Button>
    </div>
  );
}

function CredentialsForm({ expired, registrationOpen }: { expired: boolean; registrationOpen: boolean }) {
  const [creating, setCreating] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [login, loginState] = useLoginMutation();
  const [register, registerState] = useRegisterMutation();
  const { isLoading, error } = creating ? registerState : loginState;

  const emailError = !/^\S+@\S+\.\S+$/.test(email.trim()) ? 'Enter your email address' : null;
  const passwordError = !password ? 'Enter your password' : creating && password.length < MIN_PASSWORD ? `Use at least ${MIN_PASSWORD} characters` : null;

  function submit(event: FormEvent) {
    event.preventDefault();
    setAttempted(true);
    if (emailError || passwordError || isLoading) return;
    void (creating ? register : login)({ email: email.trim(), password });
  }

  function switchMode() {
    setCreating(!creating);
    setAttempted(false);
    setPassword('');
    loginState.reset();
    registerState.reset();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold text-slate-900">{creating ? 'Create your account' : 'Log in'}</h1>
      {expired && !creating && !error && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Your session has ended. Please log in again.</p>}
      <Field label="Email" htmlFor="auth-email" error={attempted ? emailError : null}>
        <Input id="auth-email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" htmlFor="auth-password" error={attempted ? passwordError : null} hint={creating ? `At least ${MIN_PASSWORD} characters` : undefined}>
        <Input
          id="auth-password"
          type="password"
          autoComplete={creating ? 'new-password' : 'current-password'}
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {error && <InlineError message={errorMessage(error)} />}
      <Button type="submit" variant="primary" disabled={isLoading}>
        {isLoading ? 'Please wait...' : creating ? 'Create account' : 'Log in'}
      </Button>
      {registrationOpen && (
        <button type="button" onClick={switchMode} className="text-sm font-medium text-emerald-700 hover:underline">
          {creating ? 'I already have an account' : 'Create an account'}
        </button>
      )}
    </form>
  );
}
