"use client";

import { useTransition, type FormEvent } from "react";

/**
 * Submits a form to an action without losing what is on screen. Through the form's own `action` prop, React
 * resets the form afterwards: controlled checkboxes, radio buttons and menus show their first values again while
 * the state still holds the person's choice, and the next save can send the wrong one (AUDIT-02 A1, A2).
 */
export function useKeptSubmit(action: (form: FormData) => void) {
  const [, startTransition] = useTransition();
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The pressed button's own name and value belong to the form data, as in a normal submit.
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => action(form));
  };
}
