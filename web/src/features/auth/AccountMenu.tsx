import { useState } from 'react';
import { useSelector } from 'react-redux';
import { errorMessage } from '../../app/errors';
import type { RootState } from '../../app/store';
import { Button, Checkbox, CheckboxLabel, InlineError, Modal } from '../../components/ui';
import { useLogoutMutation } from './authApi';

/** The logged-in email, opening the way out. */
export function AccountMenu({ className }: { className?: string }) {
  const email = useSelector((state: RootState) => state.auth.email);
  const [open, setOpen] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const [logout, { isLoading, error }] = useLogoutMutation();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Account: ${email}`}
        className={`min-w-0 truncate rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-600 hover:bg-slate-100 ${className ?? ''}`}
      >
        {email}
      </button>
      <Modal open={open} title="Account" onClose={() => setOpen(false)}>
        <div className="flex flex-col gap-4 p-4">
          <p className="break-all text-sm text-slate-600">Logged in as {email}</p>
          <CheckboxLabel>
            <Checkbox checked={everywhere} onChange={(e) => setEverywhere(e.target.checked)} />
            Log out on all my devices
          </CheckboxLabel>
          {error && <InlineError message={errorMessage(error)} />}
          <Button variant="primary" disabled={isLoading} onClick={() => void logout({ everywhere })}>
            Log out
          </Button>
        </div>
      </Modal>
    </>
  );
}
