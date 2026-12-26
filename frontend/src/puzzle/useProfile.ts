import { useCallback, useEffect, useRef, useState } from 'react';
import {
  describeError,
  fetchProfile,
  postAttempt,
  resetProfile as resetProfileApi,
  updateChessComRating,
  type AttemptInput,
  type Profile,
} from '../api';

export interface ProfileApi {
  profile: Profile | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  /** Отправить попытку на сервер; ошибка сети не ломает тренировку. */
  recordAttempt: (input: AttemptInput) => void;
  saveChessComRating: (rating: number) => Promise<boolean>;
  resetProfile: () => Promise<void>;
}

/** Профиль тренажёра: рейтинг Glicko-2, время решения и история попыток (SQLite на сервере). */
export function useProfile(): ProfileApi {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const mountSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    const seq = ++mountSeqRef.current;
    setLoading(true);
    try {
      const data = await fetchProfile();
      if (seq !== mountSeqRef.current) return;
      setProfile(data);
      setError(null);
    } catch (err) {
      if (seq !== mountSeqRef.current) return;
      setError(describeError(err, 'Не удалось загрузить профиль'));
    } finally {
      if (seq === mountSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      mountSeqRef.current += 1;
    };
  }, [refresh]);

  const recordAttempt = useCallback((input: AttemptInput) => {
    void postAttempt(input)
      .then((result) => {
        setProfile(result.profile);
        setError(null);
      })
      .catch((err) => {
        setError(describeError(err, 'Не удалось сохранить попытку'));
      });
  }, []);

  const saveChessComRating = useCallback(async (rating: number): Promise<boolean> => {
    try {
      const data = await updateChessComRating(rating);
      setProfile(data);
      setError(null);
      return true;
    } catch (err) {
      setError(describeError(err, 'Не удалось сохранить рейтинг chess.com'));
      return false;
    }
  }, []);

  const resetProfile = useCallback(async () => {
    try {
      const data = await resetProfileApi();
      setProfile(data);
      setError(null);
    } catch (err) {
      setError(describeError(err, 'Не удалось сбросить профиль'));
    }
  }, []);

  return { profile, error, loading, refresh, recordAttempt, saveChessComRating, resetProfile };
}
