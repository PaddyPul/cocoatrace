import { useId } from 'react';
import { useLanguage } from './LanguageProvider';
import { normalizeLanguage } from './locale';

export function LanguageSelector() {
  const { language, setLanguage, saved, t } = useLanguage();
  const selectorId = useId();
  return (
    <div className="max-w-48 text-xs">
      <div className="flex flex-wrap items-center gap-1">
        <label htmlFor={selectorId}>{t('shell.language')}</label>
        <select
          id={selectorId}
          className="rounded-lg border border-border bg-surface px-2 py-2"
          title={t('shell.device')}
          value={language}
          onChange={(event) => setLanguage(normalizeLanguage(event.target.value))}
        >
          <option value="en" lang="en">
            English
          </option>
          <option value="fr" lang="fr">
            Français
          </option>
        </select>
      </div>
      <p className="mt-1 text-[10px] text-text-muted">{t('shell.scope')}</p>
      {!saved && (
        <p role="status" className="mt-1 text-amber-300">
          {t('shell.storage')}
        </p>
      )}
    </div>
  );
}
