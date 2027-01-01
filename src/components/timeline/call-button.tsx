"use client";

import { useState } from "react";
import { Phone, PhoneCall } from "lucide-react";

import { LOG_CALL_EVENT } from "./composer";

/** Dials, and then offers to write down how it went, which is further down the page. */
export function CallButton({ phone }: { phone: string }) {
  const [hasDialled, setDialled] = useState(false);
  return (
    <>
      <a href={`tel:${phone}`} className="btn" onClick={() => setDialled(true)}>
        <Phone size={15} aria-hidden /> Call
      </a>
      {hasDialled ? (
        <button type="button" className="btn" onClick={() => window.dispatchEvent(new Event(LOG_CALL_EVENT))}>
          <PhoneCall size={15} aria-hidden /> Log this call
        </button>
      ) : null}
    </>
  );
}
