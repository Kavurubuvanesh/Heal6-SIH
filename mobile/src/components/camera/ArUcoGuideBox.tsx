import React from 'react';
import { View, StyleSheet } from 'react-native';

export interface ReticleLayout {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ArUcoGuideBoxProps {
  isAligned?: boolean;
  markerLocked?: boolean;
  topInset?: number;
  bottomInset?: number;
  onBoxLayout?: (layout: ReticleLayout) => void;
}

/**
 * Clean, patient-friendly Apple Camera-style framing window.
 * Softly dims the outer edges so patients naturally center their foot
 * without distracting developer crosshairs or technical ArUco labels.
 */
export const ArUcoGuideBox: React.FC<ArUcoGuideBoxProps> = ({
  isAligned = false,
  markerLocked = false,
  topInset = 0,
  bottomInset = 0,
  onBoxLayout,
}) => {
  const active = isAligned || markerLocked;
  const frameColor = active ? '#34D399' : '#ACEBA7';

  return (
    <View
      style={[
        styles.wrapper,
        {
          paddingTop: Math.max(topInset + 88, 100),
          paddingBottom: Math.max(bottomInset + 168, 184),
        },
      ]}
      pointerEvents="none"
    >
      <View
        onLayout={(e) => {
          if (onBoxLayout) {
            const { x, y, width, height } = e.nativeEvent.layout;
            onBoxLayout({ x, y, width, height });
          }
        }}
        style={[
          styles.box,
          {
            borderColor: active ? 'rgba(52, 211, 153, 0.72)' : 'rgba(255, 255, 255, 0.28)',
          },
        ]}
      >
        <View style={[styles.corner, styles.topLeft, { borderColor: frameColor }]} />
        <View style={[styles.corner, styles.topRight, { borderColor: frameColor }]} />
        <View style={[styles.corner, styles.bottomLeft, { borderColor: frameColor }]} />
        <View style={[styles.corner, styles.bottomRight, { borderColor: frameColor }]} />
      </View>
    </View>
  );
};

const CORNER_SIZE = 30;

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 5,
  },
  box: {
    width: '80%',
    maxHeight: '100%',
    aspectRatio: 3 / 4,
    borderRadius: 24,
    borderWidth: 1,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: CORNER_SIZE,
    height: CORNER_SIZE,
    borderWidth: 3.5,
  },
  topLeft: {
    top: -1.5,
    left: -1.5,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: 24,
  },
  topRight: {
    top: -1.5,
    right: -1.5,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: 24,
  },
  bottomLeft: {
    bottom: -1.5,
    left: -1.5,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: 24,
  },
  bottomRight: {
    bottom: -1.5,
    right: -1.5,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: 24,
  },
});
