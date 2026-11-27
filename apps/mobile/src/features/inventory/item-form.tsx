import { ITEM_LIMITS, ItemInputSchema, type Item, type ItemInputDraft } from '@stocksync/shared';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { z } from 'zod';
import { Button } from '@/components/button';
import { TextField } from '@/components/text-field';
import { DuplicateSkuError } from '@/db';
import { colors, font, radius, spacing } from '@/theme';

type FieldName = keyof ItemInputDraft;
type FieldErrors = Partial<Record<FieldName, string>>;

interface ItemFormProps {
  initial?: Item;
  submitLabel: string;
  /** Performs the local write. Throwing surfaces the error in the form. */
  onSubmit: (draft: ItemInputDraft) => void;
  /** Rendered below the submit button (e.g. a delete action). */
  footer?: ReactNode;
}

export function ItemForm({ initial, submitLabel, onSubmit, footer }: ItemFormProps) {
  const [sku, setSku] = useState(initial?.sku ?? '');
  const [barcode, setBarcode] = useState(initial?.barcode ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [category, setCategory] = useState(initial?.category ?? '');
  const [threshold, setThreshold] = useState(
    String(initial?.min_stock_threshold ?? ITEM_LIMITS.defaultMinStockThreshold),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  function handleSubmit() {
    const draft: ItemInputDraft = {
      sku,
      barcode,
      name,
      category,
      min_stock_threshold: threshold.trim() === '' ? undefined : Number(threshold),
    };

    const parsed = ItemInputSchema.safeParse(draft);
    if (!parsed.success) {
      const { fieldErrors } = z.flattenError(parsed.error);
      setErrors({
        sku: fieldErrors.sku?.[0],
        barcode: fieldErrors.barcode?.[0],
        name: fieldErrors.name?.[0],
        category: fieldErrors.category?.[0],
        min_stock_threshold: fieldErrors.min_stock_threshold?.[0],
      });
      return;
    }

    setErrors({});
    setFormError(null);
    try {
      onSubmit(draft);
    } catch (error) {
      if (error instanceof DuplicateSkuError) {
        setErrors({ sku: 'Another item already uses this SKU.' });
      } else {
        setFormError(error instanceof Error ? error.message : 'Could not save the item.');
      }
    }
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <View style={styles.card}>
        <TextField
          label="Name"
          value={name}
          onChangeText={setName}
          error={errors.name}
          placeholder="Copper cable 2.5mm"
          maxLength={ITEM_LIMITS.nameMax}
        />
        <TextField
          label="SKU"
          value={sku}
          onChangeText={setSku}
          error={errors.sku}
          placeholder="ELK-0042"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={ITEM_LIMITS.skuMax}
        />
        <TextField
          label="Category"
          value={category}
          onChangeText={setCategory}
          error={errors.category}
          placeholder="Electrical"
          maxLength={ITEM_LIMITS.categoryMax}
        />
        <TextField
          label="Barcode"
          value={barcode}
          onChangeText={setBarcode}
          error={errors.barcode}
          hint="Optional. EAN-13 or QR value."
          placeholder="8690000000001"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={ITEM_LIMITS.barcodeMax}
        />
        <TextField
          label="Low-stock threshold"
          value={threshold}
          onChangeText={setThreshold}
          error={errors.min_stock_threshold}
          hint="You will be warned when stock falls to this level."
          keyboardType="number-pad"
        />
      </View>

      {initial ? (
        <Text style={styles.note}>
          Stock on hand: {initial.current_stock}. Stock changes are recorded as movements, not
          edited here.
        </Text>
      ) : (
        <Text style={styles.note}>New items start with 0 in stock.</Text>
      )}

      {formError ? (
        <Text accessibilityRole="alert" style={styles.formError}>
          {formError}
        </Text>
      ) : null}

      <Button title={submitLabel} onPress={handleSubmit} />
      {footer}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  card: {
    gap: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  note: { ...font.caption, color: colors.textMuted },
  formError: {
    ...font.caption,
    color: colors.danger,
    backgroundColor: colors.dangerSurface,
    padding: spacing.md,
    borderRadius: radius.sm,
  },
});
