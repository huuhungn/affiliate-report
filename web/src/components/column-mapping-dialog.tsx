"use client";

import { useId, useMemo, useRef, useState, type SyntheticEvent } from "react";
import type { ColumnAlias, ColumnPlan } from "@/lib/api";
import { aliasesFromChoice, suggestColumns, validateMapping, type MappingChoice } from "@/lib/column-mapping";
import { AppDialog, Alert, Button, Field, NativeSelect } from "@/components/ui-system";
import styles from "./column-mapping-dialog.module.css";

const SAMPLE_CHARS = 40;
const clip = (value: string) => ([...value].length > SAMPLE_CHARS ? `${[...value].slice(0, SAMPLE_CHARS).join("")}…` : value);

/**
 * Asks the user to match the TikTok fields no column of a renamed export fills to the columns left over. Nothing is
 * matched for the user: suggestions are only preselected for fields that are not amounts, and the user confirms.
 */
export function ColumnMappingDialog({ fileName, plan, onConfirm, onCancel }: {
  fileName: string;
  plan: ColumnPlan;
  onConfirm: (aliases: ColumnAlias[]) => void;
  onCancel: () => void;
}) {
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const suggestions = useMemo(() => suggestColumns(plan), [plan]);
  const [choice, setChoice] = useState<MappingChoice>(() => Object.fromEntries(Object.entries(suggestions).filter(([, item]) => item.preselect).map(([name, item]) => [name, item.column])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const columns = useMemo(() => new Map(plan.unmatched.map((item) => [item.header, item])), [plan]);
  const required = plan.missing.filter((item) => item.required);
  const optional = plan.missing.filter((item) => !item.required);

  function pick(field: string, header: string) {
    setChoice((current) => ({ ...current, [field]: header }));
    setErrors((current) => (field in current ? Object.fromEntries(Object.entries(current).filter(([name]) => name !== field)) : current));
  }

  function submit(event: SyntheticEvent) {
    event.preventDefault();
    const found = validateMapping(plan, choice);
    setErrors(found);
    if (Object.keys(found).length) {
      // The alert below is announced on its own; the focus goes to the first select to fix.
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    onConfirm(aliasesFromChoice(plan, choice));
  }

  function fieldRow({ field, required: isRequired, money, descriptive }: ColumnPlan["missing"][number]) {
    const chosen = choice[field] ?? "";
    const hint = suggestions[field];
    const picked = columns.get(chosen);
    const values = picked?.samples ?? [];
    return (
      <Field key={field} label={field} optional={!isRequired} error={errors[field]}>
        {({ id, describedBy, invalid }) => {
          const previewId = `${id}-preview`;
          return (
            <>
              <NativeSelect
                id={id}
                value={chosen}
                aria-required={isRequired}
                aria-invalid={invalid || undefined}
                aria-describedby={[describedBy, previewId].filter(Boolean).join(" ")}
                onChange={(event) => pick(field, event.target.value)}
              >
                <option value="">{isRequired ? "Chọn cột…" : "Không ghép"}</option>
                {plan.unmatched.map((item) => <option key={item.header} value={item.header}>{item.header}</option>)}
              </NativeSelect>
              <small id={previewId} className={styles.preview} aria-live="polite">
                {chosen
                  ? <>
                    {values.length ? <>3 giá trị đầu: <span className={styles.values}>{values.map(clip).join(" · ")}</span></> : "Cột này chưa có giá trị nào."}
                    {picked && !picked.stable ? " Cột này không có tên cố định, chỉ dùng cho tệp này và không được nhớ." : ""}
                  </>
                  : descriptive
                    ? "Chưa chọn cột."
                    : `${money ? "Cột tiền" : "Trường định danh hoặc phân loại"}: bạn phải tự chọn.${hint ? ` Gợi ý, chưa chọn: «${hint.column}».` : ""}`}
              </small>
            </>
          );
        }}
      </Field>
    );
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onCancel(); }}
      title="Ghép cột của tệp"
      description={`TikTok có thể đã đổi tên cột trong ${fileName}. Chọn cột tương ứng cho từng trường còn thiếu rồi kiểm tra giá trị mẫu. Chỉ tên sản phẩm và tên cửa hàng được chọn sẵn; mọi trường khác, nhất là cột tiền, do bạn tự chọn.`}
      footer={<>
        <Button onClick={onCancel}>Huỷ, chưa nhập tệp này</Button>
        <Button tone="primary" type="submit" form={formId}>Dùng cách ghép này và nhập</Button>
      </>}
    >
      <form id={formId} ref={formRef} className={styles.form} onSubmit={submit} noValidate>
        {Object.keys(errors).length ? <Alert tone="danger" title="Chưa thể nhập tệp">Còn {Object.keys(errors).length} trường cần chọn lại: {Object.keys(errors).join(", ")}.</Alert> : null}
        <fieldset className={styles.group}>
          <legend>Trường bắt buộc</legend>
          {required.map(fieldRow)}
        </fieldset>
        {optional.length ? (
          <fieldset className={styles.group}>
            <legend>Trường tuỳ chọn, có thể để trống</legend>
            {optional.map(fieldRow)}
          </fieldset>
        ) : null}
      </form>
    </AppDialog>
  );
}
