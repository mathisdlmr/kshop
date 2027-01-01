'use client'; // Runs in the browser: only it can put the text of the address back in the field.

import Form from 'next/form';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { Icon } from './icon';

export function SearchBox() {
  const text = useSearchParams().get('q') ?? '';
  const field = useRef<HTMLInputElement>(null);
  // Follows the address, for example with "back". The field itself stays, so it keeps the focus.
  useEffect(() => {
    field.current!.value = text;
  }, [text]);
  return (
    <Form action="/cards" role="search" className="search">
      <Icon name="search" />
      <input
        ref={field}
        type="search"
        name="q"
        defaultValue={text}
        maxLength={60}
        placeholder="Chercher une carte"
        aria-label="Chercher une carte"
      />
    </Form>
  );
}
