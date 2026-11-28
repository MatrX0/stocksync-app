import { CameraView, useCameraPermissions, type BarcodeScanningResult, type BarcodeType } from 'expo-camera';
import { router, useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BottomSheet, Button, IconButton, Input, Text } from '@/components/ui';
import { NetworkSyncBanner } from '@/features/sync-status/network-status-banner';
import { useIsAdjustingStock, useScanFlow } from '@/hooks';
import { haptics } from '@/lib/haptics';
import { createStyles, useTheme } from '@/theme';
import { FRAME, Viewfinder } from './viewfinder';

const BARCODE_TYPES: BarcodeType[] = ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'];
const ON_CAMERA = '#FFFFFF';
const ON_CAMERA_MUTED = 'rgba(255, 255, 255, 0.72)';

export function ScannerScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const isAdjusting = useIsAdjustingStock();
  const [permission, requestPermission] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const { result, onCameraCode, submitCode, simulateScan, clear } = useScanFlow();

  const notFound = result?.kind === 'not-found' ? result : null;
  const paused = !isFocused || isAdjusting || manualOpen || notFound !== null;
  const granted = permission?.granted ?? false;

  // Leaving the tab (blur = focus-effect cleanup) turns the torch off and forgets the last result.
  useFocusEffect(
    useCallback(
      () => () => {
        setTorch(false);
        clear();
      },
      [clear],
    ),
  );

  const react = (outcome: ReturnType<typeof submitCode>) => {
    if (!outcome) return;
    if (outcome.kind === 'found') haptics.success();
    else haptics.warning();
  };

  // Lookup is a synchronous local SQLite query: the sheet opens in the same frame.
  const onBarcodeScanned = (scan: BarcodeScanningResult) => react(onCameraCode(scan.data, paused));

  const submitManual = () => {
    const outcome = submitCode(manualCode);
    if (!outcome) return;
    react(outcome);
    setManualOpen(false);
    setManualCode('');
  };

  return (
    <View style={styles.root}>
      {granted && isFocused ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          active={isFocused}
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: BARCODE_TYPES }}
          onBarcodeScanned={onBarcodeScanned}
        />
      ) : null}

      <Viewfinder
        paused={paused || !granted}
        tint={notFound ? colors.pending : ON_CAMERA}
        below={
          <View style={styles.instruction} pointerEvents="box-none">
            {!permission ? null : granted ? (
              <Text variant="bodyStrong" align="center" style={{ color: notFound ? colors.pending : ON_CAMERA }}>
                {notFound ? 'No item matches this code' : 'Point at a barcode or QR code'}
              </Text>
            ) : (
              <View style={styles.permission}>
                <Text variant="heading" align="center" style={{ color: ON_CAMERA }}>
                  Camera access is off
                </Text>
                <Text variant="body" align="center" style={{ color: ON_CAMERA_MUTED }}>
                  Allow the camera to scan barcodes. You can still type a SKU or simulate a scan.
                </Text>
                <Button
                  title={permission.canAskAgain ? 'Allow camera' : 'Open settings'}
                  variant="secondary"
                  icon="camera"
                  onPress={() => (permission.canAskAgain ? void requestPermission() : void Linking.openSettings())}
                />
              </View>
            )}
            {notFound ? (
              <Text variant="mono" align="center" style={{ color: ON_CAMERA_MUTED }}>
                {notFound.code}
              </Text>
            ) : null}
          </View>
        }
      />

      {/* Top chrome */}
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <View style={styles.bannerPill}>
          <NetworkSyncBanner variant="compact" />
        </View>
        <IconButton
          icon={torch ? 'zap' : 'zap-off'}
          variant="camera"
          accessibilityLabel={torch ? 'Turn flashlight off' : 'Turn flashlight on'}
          selected={torch}
          disabled={!granted}
          onPress={() => setTorch((on) => !on)}
        />
      </View>

      {/* Thumb zone */}
      <View style={styles.bottom}>
        {notFound ? (
          <View style={styles.actions}>
            <Button
              title="Add as new item"
              icon="plus"
              size="lg"
              onPress={() => {
                router.push({ pathname: '/items/new', params: { barcode: notFound.code } });
                clear();
              }}
            />
            <Button title="Scan again" variant="secondary" size="lg" onPress={clear} />
          </View>
        ) : (
          <View style={styles.actions}>
            <Button
              title="Simulate barcode scan"
              icon="zap"
              size="lg"
              haptic={false}
              onPress={() => react(simulateScan())}
              accessibilityHint="Picks a random item, as if its barcode was scanned"
            />
            <Button title="Type SKU or barcode" icon="type" variant="secondary" size="lg" onPress={() => setManualOpen(true)} />
          </View>
        )}
      </View>

      <BottomSheet
        visible={manualOpen}
        onClose={() => setManualOpen(false)}
        title="Find an item"
        footer={<Button title="Find item" size="lg" onPress={submitManual} disabled={!manualCode.trim()} />}
      >
        <Input
          label="SKU or barcode"
          mono
          autoFocus
          value={manualCode}
          onChangeText={setManualCode}
          placeholder="ELK-0042"
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={submitManual}
          hint="Matches the SKU (any case) or the exact barcode."
        />
      </BottomSheet>
    </View>
  );
}

const useStyles = createStyles((t) => ({
  root: { flex: 1, backgroundColor: '#05070A' },
  top: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: t.spacing.lg,
  },
  bannerPill: { flexShrink: 1 },
  instruction: { paddingTop: t.spacing.lg, paddingHorizontal: t.spacing.xl, alignItems: 'center', gap: t.spacing.sm },
  permission: { gap: t.spacing.md, alignItems: 'center', maxWidth: FRAME.width + 40 },
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: t.spacing.lg,
    paddingBottom: t.spacing.lg,
  },
  actions: { gap: t.spacing.sm },
}));
