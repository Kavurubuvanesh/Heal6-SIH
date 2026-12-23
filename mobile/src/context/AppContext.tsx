import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppStorage, Language } from '../services/appStorage';
import { OfflineStorage } from '../services/offlineStorage';
import { UserProfile } from '../types/profile.types';
import { AuthService } from '../api/authService';
import { clearCachedClinicalPdfs } from '../utils/pdfDownload';

interface AppContextValue {
  language: Language;
  setLanguage: (language: Language) => Promise<void>;
  profile: UserProfile | null;
  setProfile: (profile: UserProfile | null) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
  symptomFlags: Record<string, boolean>;
  setSymptomFlags: (flags: Record<string, boolean>) => void;
  toggleSymptomFlag: (key: string) => void;
  resetSymptomFlags: () => void;
}

const AppContext = createContext<AppContextValue | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<Language>('english');
  const [profile, setProfileState] = useState<UserProfile | null>(null);
  const [symptomFlags, setSymptomFlagsState] = useState<Record<string, boolean>>({
    ulcer: false,
    redness: false,
    swelling: false,
    warmth: false,
    pain: false,
    numbness: false,
    tingling: false,
  });

  const profileEmailRef = useRef<string | null>(null);
  profileEmailRef.current = profile?.email || null;

  useEffect(() => {
    Promise.all([AppStorage.getLanguage(), AppStorage.getProfile()]).then(([lang, localProfile]) => {
      setLanguageState(lang);
      setProfileState(localProfile);
    });
  }, []);

  const setLanguage = useCallback(async (value: Language) => {
    setLanguageState(value);
    await AppStorage.setLanguage(value);
  }, []);

  const refreshProfile = useCallback(async () => {
    const local = await AppStorage.getProfile();
    try {
      const remote = await AuthService.getProfile();
      if (remote) {
        setProfileState(remote);
        await AppStorage.setProfile(remote);
        return;
      }
    } catch {}
    setProfileState(local);
  }, []);

  const signOut = useCallback(async () => {
    const prevEmail = profileEmailRef.current;
    await AppStorage.clearAuth();
    await Promise.all([
      OfflineStorage.clearUserAssessments(prevEmail).catch(() => {}),
      OfflineStorage.clearUserAssessments('guest').catch(() => {}),
      clearCachedClinicalPdfs().catch(() => {}),
    ]);
    setProfileState(null);
    setSymptomFlagsState({
      ulcer: false,
      redness: false,
      swelling: false,
      warmth: false,
      pain: false,
      numbness: false,
      tingling: false,
    });
  }, []);

  const toggleSymptomFlag = useCallback((key: string) => {
    setSymptomFlagsState((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }, []);

  const setSymptomFlags = useCallback((flags: Record<string, boolean>) => {
    setSymptomFlagsState(flags);
  }, []);

  const resetSymptomFlags = useCallback(() => {
    setSymptomFlagsState({
      ulcer: false,
      redness: false,
      swelling: false,
      warmth: false,
      pain: false,
      numbness: false,
      tingling: false,
    });
  }, []);

  const value = useMemo(
    () => ({
      language,
      setLanguage,
      profile,
      setProfile: setProfileState,
      refreshProfile,
      signOut,
      symptomFlags,
      setSymptomFlags,
      toggleSymptomFlag,
      resetSymptomFlags,
    }),
    [language, setLanguage, profile, refreshProfile, signOut, symptomFlags, setSymptomFlags, toggleSymptomFlag, resetSymptomFlags]
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
};
