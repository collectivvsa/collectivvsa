// Two refusals for the send-a-code proof: messages from shared or no-reply addresses, and replies,
// forwards and automatic replies, since an outsider could get either to carry the words under the
// company's signature.

const SHARED_LOCAL_PARTS = new Set([
  'abuse', 'accounts', 'accounting', 'admin', 'administrator', 'alerts', 'billing', 'bounce', 'bounces',
  'careers', 'contact', 'customercare', 'customerservice', 'customer-service', 'customer.service',
  'feedback', 'hello', 'help', 'helpdesk', 'hostmaster', 'hr', 'info', 'information', 'invoices', 'it',
  'jobs', 'legal', 'mail', 'mailer-daemon', 'marketing', 'news', 'newsletter', 'noreply', 'no-reply',
  'no_reply', 'donotreply', 'do-not-reply', 'do_not_reply', 'notification', 'notifications', 'notify',
  'office', 'orders', 'payroll', 'postmaster', 'press', 'privacy', 'reception', 'recruiting', 'reply',
  'sales', 'security', 'service', 'services', 'support', 'survey', 'surveys', 'team', 'tickets',
  'webmaster',
]);

export function isSharedAddress(normalizedAddress: string): boolean {
  const local = normalizedAddress.slice(0, normalizedAddress.lastIndexOf('@'));
  if (SHARED_LOCAL_PARTS.has(local)) return true;
  return /^(no[-_.]?reply|do[-_.]?not[-_.]?reply)/.test(local);
}

const REPLY_PREFIX =
  /^\s*(?:\[[^\]]*\]\s*)?(?:re|aw|sv|vs|antw|odp|ynt|r|fw|fwd|rv|res|enc|wg|tr|i|doorst|vb)\s*(?:\[\d+\]|\(\d+\))?\s*:/i;
const AUTO_REPLY_PREFIX =
  /^\s*(?:automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of office|respuesta autom[aá]tica|fuera de la oficina|resposta autom[aá]tica|r[ée]ponse automatique|abwesenheitsnotiz|automatische antwort|risposta automatica|automatisch antwoord)\s*:/i;

export function isReplyOrForwardSubject(subject: string): boolean {
  return REPLY_PREFIX.test(subject) || AUTO_REPLY_PREFIX.test(subject);
}
