import { useState } from 'react'

type Props = { label: string } & (
  | { name: string; onSave: (name: string) => void }
  | { grams: number; onSave: (grams: number) => void }
)

// 清空欄位重打時保留上次有效的資料，避免錯誤的用量進入早餐和備份。
export default function IngredientField(props: Props) {
  const [input, setInput] = useState<string>()
  const numeric = 'grams' in props
  const value = input ?? (numeric ? String(props.grams) : props.name)
  const valid = numeric ? Number.isFinite(Number(value)) && Number(value) > 0 : !!value.trim()
  return (
    <input
      type={numeric ? 'number' : 'text'} inputMode={numeric ? 'decimal' : undefined}
      step={numeric ? 'any' : undefined} min={numeric ? 0 : undefined}
      className={numeric ? 'narrow' : undefined} style={numeric ? undefined : { flex: '1 1 100%' }}
      aria-label={props.label} aria-invalid={!valid} value={value}
      onChange={(e) => {
        const text = e.target.value
        setInput(text)
        if (numeric) {
          if (Number.isFinite(Number(text)) && Number(text) > 0) props.onSave(Number(text))
        } else if (text.trim()) props.onSave(text)
      }}
      onBlur={() => { if (valid) setInput(undefined) }}
    />
  )
}
