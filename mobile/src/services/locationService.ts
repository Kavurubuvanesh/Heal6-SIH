import * as Location from 'expo-location';
import { GeoLocation } from '../types/assessment.types';

const NULL_LOCATION: GeoLocation = { latitude: null, longitude: null };
const GPS_TIMEOUT_MS = 4000;

export const LocationService = {
  /**
   * Always resolves quickly (<=4s) — never hangs indoors and never throws.
   * Prefers cached last-known position before falling back to a bounded GPS fix.
   */
  async getCurrentLocation(): Promise<GeoLocation> {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        return NULL_LOCATION;
      }

      // 1. Instant cached position (avoids indoor GPS lock stall)
      try {
        const lastKnown = await Location.getLastKnownPositionAsync({ maxAge: 300_000 });
        if (lastKnown?.coords) {
          return {
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          };
        }
      } catch {
        // continue to bounded live fix
      }

      // 2. Bounded 4-second live GPS lookup
      const position = await Promise.race([
        Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), GPS_TIMEOUT_MS)),
      ]);

      if (!position?.coords) {
        return NULL_LOCATION;
      }

      return {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      };
    } catch (error) {
      if (__DEV__) {
        console.warn('[LocationService] failed to get location:', error);
      }
      return NULL_LOCATION;
    }
  },
};
