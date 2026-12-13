"use client";

import { Button, Modal } from "@heroui/react";

/** A small dialog around one form: title, short description, Cancel and a submit button. */
export function FormModal({ open, title, description, submitLabel, busyLabel = "Saving…", busy, disabled, danger, onClose, onSubmit, children, size = "sm" }: {
  open: boolean; title: string; description: React.ReactNode; submitLabel: string; busyLabel?: string; busy: boolean; disabled?: boolean;
  /** The submit button deletes or ends something. */
  danger?: boolean;
  onClose: () => void; onSubmit: () => void; children?: React.ReactNode; size?: "sm" | "md" | "lg";
}) {
  return (
    <Modal isOpen={open} onOpenChange={(o) => !o && onClose()}>
      <Modal.Backdrop variant="blur">
        <Modal.Container size={size}>
          <Modal.Dialog aria-label={title} className="font-console">
            <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
              <Modal.Header className="flex flex-col items-start gap-1">
                <Modal.Heading className="text-base font-semibold">{title}</Modal.Heading>
                <p className="text-[13px] leading-5 text-console-ink-2">{description}</p>
              </Modal.Header>
              {children && <Modal.Body className="space-y-4 py-4 text-[13px]">{children}</Modal.Body>}
              <Modal.Footer className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onPress={onClose}>Cancel</Button>
                <Button type="submit" variant={danger ? "danger" : "primary"} size="sm" isDisabled={busy || disabled}>{busy ? busyLabel : submitLabel}</Button>
              </Modal.Footer>
            </form>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
