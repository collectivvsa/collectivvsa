// A case reference on a moderation banner, for a member to quote when writing to the operators.
export function CaseReference({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="text-sm mb-2">
      <p>
        {label} <code className="font-mono select-all break-all">{value}</code>
      </p>
      <p className="text-xs">{hint}</p>
    </div>
  );
}
