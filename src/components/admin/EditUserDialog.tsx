"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Copy, KeyRound, Pencil } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/fields";
import { Modal } from "@/components/ui/Modal";
import { api } from "@/lib/client/api";
import type { DirectoryUser } from "@/components/admin/UserDirectory";

/**
 * Correct an employee's profile on their behalf — the "the admin has to
 * manually edit a data for a driver" case. Only name and phone are editable:
 * roles and status have dedicated controls with their own invariants, and the
 * email is the Firebase Auth identity key so it is read-only here.
 *
 * The password section does not reveal a stored password (none exists): it
 * issues a fresh temporary one, shown once, and forces a change at sign-in.
 */
export function EditUserDialog({
  user,
  onSave,
  canResetPassword = false,
  isCurrentUser = false,
}: {
  user: DirectoryUser;
  onSave?: () => void;
  canResetPassword?: boolean;
  isCurrentUser?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function openDialog() {
    setName(user.name);
    setPhone(user.phone ?? "");
    setError(null);
    setResetError(null);
    setTempPassword(null);
    setCopied(false);
    setOpen(true);
  }

  function closeDialog() {
    setOpen(false);
    setTempPassword(null);
    setCopied(false);
    setResetError(null);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/v1/users/${user.id}`, { name: name.trim(), phone: phone.trim() });
      setOpen(false);
      onSave?.();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the record");
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    setResetBusy(true);
    setResetError(null);
    setTempPassword(null);
    setCopied(false);
    try {
      const result = await api.post<{ tempPassword: string }>(
        `/api/v1/users/${user.id}/password/reset`,
      );
      setTempPassword(result.tempPassword);
      router.refresh();
    } catch (err) {
      setResetError(err instanceof Error ? err.message : "Could not reset the password");
    } finally {
      setResetBusy(false);
    }
  }

  async function copyPassword() {
    if (!tempPassword) return;
    try {
      await navigator.clipboard.writeText(tempPassword);
      setCopied(true);
    } catch {
      setResetError("Copy failed — select the password and copy it manually.");
    }
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={openDialog} aria-label={`Edit ${user.name}`}>
        <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
        Edit
      </Button>

      <Modal
        open={open}
        onClose={closeDialog}
        title="Edit employee record"
        description={`${user.email} · ${user.roles.join(" · ")}`}
        footer={
          <>
            <Button variant="ghost" onClick={closeDialog}>
              Cancel
            </Button>
            <Button variant="accent" type="submit" form="edit-user-form" isLoading={busy}>
              Save changes
            </Button>
          </>
        }
      >
        <>
          <form id="edit-user-form" onSubmit={onSubmit} className="flex flex-col gap-4">
            <Field label="Full name" required htmlFor="eu-name">
              <Input
                id="eu-name"
                name="name"
                required
                maxLength={200}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field
              label="Phone"
              hint="Used for trip-day contact. Leave empty to clear it."
              htmlFor="eu-phone"
            >
              <Input
                id="eu-phone"
                name="phone"
                type="tel"
                maxLength={50}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </Field>
            <p className="field-hint">
              Email, roles and account status are managed separately so their invariants (last
              administrator, session revocation) still apply.
            </p>
            {error && (
              <p role="alert" className="field-error">
                {error}
              </p>
            )}
          </form>

          {canResetPassword && !isCurrentUser && (
            <div className="border-hairline mt-5 flex flex-col gap-3 border-t pt-4">
              <div className="flex items-start gap-2">
                <KeyRound aria-hidden="true" className="text-muted mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-body-sm font-medium">Employee forgot their password?</p>
                  <p className="text-body-xs text-muted">
                    Issue a new temporary password to share with them directly. They are signed out
                    everywhere and must choose a new password at sign-in. This is audited.
                  </p>
                </div>
              </div>

              {tempPassword ? (
                <div className="border-success/30 bg-success/10 rounded-md border p-3">
                  <p className="text-body-xs text-success mb-2 font-medium">
                    Temporary password — shown once
                  </p>
                  <code className="bg-surface border-hairline text-body-sm block rounded border px-3 py-2 font-mono break-all">
                    {tempPassword}
                  </code>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="secondary" onClick={copyPassword}>
                      <Copy aria-hidden="true" className="h-3.5 w-3.5" />
                      {copied ? "Copied" : "Copy"}
                    </Button>
                    <span className="text-body-xs text-muted">
                      Share by phone/WhatsApp, not email.
                    </span>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={resetPassword}
                  isLoading={resetBusy}
                  disabled={resetBusy}
                >
                  Reset &amp; show temporary password
                </Button>
              )}

              {resetError && (
                <p role="alert" className="field-error">
                  {resetError}
                </p>
              )}
            </div>
          )}
        </>
      </Modal>
    </>
  );
}
