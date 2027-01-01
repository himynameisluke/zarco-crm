"use client";

/** The last resort, when the layout itself fails. It cannot rely on any of our styles. */
export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en-GB">
      <body style={{ fontFamily: "system-ui, sans-serif", textAlign: "center", padding: "20vh 24px", color: "#2b1b0e" }}>
        <h1 style={{ fontSize: 22 }}>Something went wrong</h1>
        <p>The page could not be loaded.</p>
        <button type="button" onClick={reset} style={{ padding: "8px 16px", fontSize: 15 }}>
          Try again
        </button>
      </body>
    </html>
  );
}
