import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Heal6Logo } from './Heal6Logo';
import { Colors } from '../../constants/colors';

export const Header = ({ title }: { title?: string }) => {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.container, { paddingTop: Math.max(insets.top, 8) }]}>
      <Heal6Logo compact />
      {title ? (
        <Text numberOfLines={1} style={styles.title}>
          {title}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(18, 70, 78, 0.10)',
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: Colors.primaryDark,
    marginLeft: 10,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
});
