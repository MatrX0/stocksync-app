import { ITEM_LIMITS, ItemInputSchema, type Item, type ItemInputDraft } from '@stocksync/shared';
import { useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { z } from 'zod';
import { Button, Card, Input, Text } from '@/components/ui';
import { formatCount } from '@/domain/format';
import { DuplicateSkuError } from '@/hooks';
import { createStyles } from '@/theme';

type FieldErrors = Partial<Record<keyof ItemInputDraft, string>>;

interface ItemFormProps {
  initial?: Pick<Item, 'sku' | 'barcode' | 'name' | 'category' | 'min_stock_threshold' | 'current_stock'>;
  /** Prefill for a new item (e.g. an unknown scanned barcode). */
  initialBarcode?: string;
  submitLabel: string;
  /** Performs the local write; throwing surfaces the error in the form. */
  onSubmit: (draft: ItemInputDraft) => void;
  footer?: ReactNode;
}

export function ItemForm({ initial, initialBarcode, submitLabel, onSubmit, footer }: ItemFormProps) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(initial?.name ?? '');
  const [sku, setSku] = useState(initial?.sku ?? '');
  const [category, setCategory] = useState(initial?.category ?? '');
  const [barcode, setBarcode] = useState(initial?.barcode ?? initialBarcode ?? '');
  const [threshold, setThreshold] = useState(
    String(initial?.min_stock_threshold ?? ITEM_LIMITS.defaultMinStockThreshold),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const skuRef = useRef<TextInputInstance>(null);
  const categoryRef = useRef<TextInputInstance>(null);
  const barcodeRef = useRef<TextInputInstance>(null);
  const thresholdRef = useRef<TextInputInstance>(null);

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
        name: fieldErrors.name?.[0],
        sku: fieldErrors.sku?.[0],
        category: fieldErrors.category?.[0],
        barcode: fieldErrors.barcode?.[0],
        min_stock_threshold: fieldErrors.min_stock_threshold?.[0],
      });
      return;
    }
    setErrors({});
    setFormError(null);
    try {
      onSubmit(draft);
    } catch (error) {
      if (error instanceof DuplicateSkuError) setErrors({ sku: 'Another item already uses this SKU.' });
      else setFormError(error instanceof Error ? error.message : 'The item could not be saved.');
    }
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}
      keyboardShouldPersistTaps="handled"
      automaticallyAdjustKeyboardInsets
    >
      <Card style={styles.card}>
        <Input
          label="Name"
          value={name}
          onChangeText={setName}
          error={errors.name}
          placeholder="Copper cable 2.5 mm²"
          maxLength={ITEM_LIMITS.nameMax}
          returnKeyType="next"
          onSubmitEditing={() => skuRef.current?.focus()}
        />
        <View style={styles.row}>
          <View style={styles.flex}>
            <Input
              ref={skuRef}
              label="SKU"
              mono
              value={sku}
              onChangeText={setSku}
              error={errors.sku}
              placeholder="ELK-0042"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={ITEM_LIMITS.skuMax}
              returnKeyType="next"
              onSubmitEditing={() => categoryRef.current?.focus()}
            />
          </View>
          <View style={styles.flex}>
            <Input
              ref={categoryRef}
              label="Category"
              value={category}
              onChangeText={setCategory}
              error={errors.category}
              placeholder="Electrical"
              maxLength={ITEM_LIMITS.categoryMax}
              returnKeyType="next"
              onSubmitEditing={() => barcodeRef.current?.focus()}
            />
          </View>
        </View>
        <Input
          ref={barcodeRef}
          label="Barcode"
          mono
          value={barcode}
          onChangeText={setBarcode}
          error={errors.barcode}
          hint="Optional. EAN-13, UPC or QR value."
          placeholder="8690001042018"
          keyboardType="number-pad"
          autoCorrect={false}
          maxLength={ITEM_LIMITS.barcodeMax}
          returnKeyType="next"
          onSubmitEditing={() => thresholdRef.current?.focus()}
        />
        <Input
          ref={thresholdRef}
          label="Low-stock threshold"
          mono
          value={threshold}
          onChangeText={setThreshold}
          error={errors.min_stock_threshold}
          hint="The item is flagged as low stock at or below this count."
          keyboardType="number-pad"
          returnKeyType="done"
        />
      </Card>

      <Text variant="caption" tone="muted">
        {initial
          ? `On hand: ${formatCount(initial.current_stock)}. Stock is changed with movements from the stock sheet, not edited here.`
          : 'New items start at 0. Record the opening count as a restock afterwards.'}
      </Text>

      {formError ? (
        <Text variant="caption" tone="failed" accessibilityRole="alert">
          {formError}
        </Text>
      ) : null}

      <Button title={submitLabel} size="lg" onPress={handleSubmit} />
      {footer}
    </ScrollView>
  );
}

const useStyles = createStyles((t) => ({
  scroll: { flex: 1, backgroundColor: t.colors.bg },
  content: { padding: t.spacing.lg, gap: t.spacing.lg },
  card: { gap: t.spacing.lg },
  row: { flexDirection: 'row', gap: t.spacing.md },
  flex: { flex: 1 },
}));
