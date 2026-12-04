/** Mail addresses on the site: plain text or a mail link, written by React like any other text. */

/** An address as plain text. */
export function MailText({ email, className }: { email: string; className?: string }) {
  return <span className={className}>{email}</span>;
}

/** An address as a mail link; `subject` and `body` are escaped into the link. */
export function MailLink({ email, subject, body, className, label }: { email: string; subject?: string; body?: string; className?: string; label?: string }) {
  const q = [subject ? `subject=${encodeURIComponent(subject)}` : "", body ? `body=${encodeURIComponent(body)}` : ""].filter(Boolean).join("&");
  return (
    <a href={`mailto:${email}${q ? `?${q}` : ""}`} className={className}>
      {label ?? email}
    </a>
  );
}
