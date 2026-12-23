import { Linking, Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';
import { ScreeningService } from '../api/screeningService';

export async function downloadAndShareClinicalPdf(reportNumber: string): Promise<void> {
  const url = await ScreeningService.getPdfLink(reportNumber);
  if (!url) {
    throw new Error('The server did not return a valid PDF download link.');
  }

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      const popup = window.open(url, '_blank', 'noopener,noreferrer');
      if (popup) return;
    }
    await Linking.openURL(url);
    return;
  }

  const safeName = `Heal6_${String(reportNumber || 'report').replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  const destFile = new File(Paths.cache, safeName);
  const downloaded = await File.downloadFileAsync(url, destFile, { idempotent: true });

  if (!downloaded?.uri) {
    throw new Error('Could not save the clinical PDF to device cache.');
  }
  if (typeof downloaded.size === 'number' && downloaded.size === 0) {
    throw new Error('Downloaded PDF file was empty.');
  }

  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(downloaded.uri, {
      mimeType: 'application/pdf',
      dialogTitle: 'Clinical Report PDF',
      UTI: 'com.adobe.pdf',
    });
    return;
  }

  try {
    await WebBrowser.openBrowserAsync(url);
  } catch {
    await Linking.openURL(url);
  }
}

export async function clearCachedClinicalPdfs(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const cacheDir = new Directory(Paths.cache);
    const entries = cacheDir.list();
    for (const entry of entries) {
      if (entry instanceof File && entry.name.startsWith('Heal6_') && (entry.name.endsWith('.pdf') || entry.name.endsWith('.json'))) {
        try {
          entry.delete();
        } catch {
          // ignore individual file cleanup errors
        }
      }
    }
  } catch {
    // ignore cache enumeration errors
  }
}
