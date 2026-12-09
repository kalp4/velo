import React from 'react';
import { X } from 'lucide-react';
import { BrandLogo } from './Controls';

export function AuthScreen({ theme, savedAccounts, loginError, onGoogleLogin, onRemoveSavedAccount }) {
  return (
    <div
      className={`h-full w-full ${theme.bg} custom-scroll select-none relative md:flex md:flex-col md:items-center md:px-6 md:pb-6 md:pt-[max(calc(env(safe-area-inset-top,0px)+12px),40px)]`}
    >
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-x-0 top-32 md:inset-0 md:m-auto md:max-w-lg md:h-96 h-64 z-0 ${theme.surfaceHalo}`}
      />
      <div
        className={`min-h-full w-full ${theme.bg} ${theme.appFrame} flex flex-col justify-between gap-3 px-7 max-w-md mx-auto relative z-10 pt-[max(calc(env(safe-area-inset-top,0px)+12px),20px)] pb-[max(calc(env(safe-area-inset-bottom,0px)+10px),20px)] md:min-h-0 md:h-auto md:my-auto md:rounded-[36px] md:p-8 md:gap-6 md:border-2 ${theme.authFrame}`}
      >
        {loginError && (
          <p role="alert" className={`relative z-10 p-3 rounded-2xl text-sm ${theme.warningBanner}`}>
            {loginError}
          </p>
        )}

      <div className="relative z-10 flex flex-col items-center text-center space-y-3">
        <div
          className={`p-3.5 rounded-[34px] border-2 mb-1 ${theme.outline} ${theme.authLogoBox}`}
        >
          <BrandLogo className="w-24 h-24" />
        </div>
        <span
          className={`px-3 py-1 rounded-full text-[11px] font-display font-bold uppercase tracking-wider border-2 ${theme.accentBadge} ${theme.outline} ${theme.authBadgeShadow}`}
        >
          Personal Finance Tracker
        </span>
        <h1 className={`text-4xl font-display font-bold tracking-tight ${theme.textPrimary}`}>Velo</h1>
        <p className={`text-sm max-w-[260px] font-medium leading-relaxed ${theme.textSecondary}`}>
          Multi-wallet expense tracking with instant Apple Shortcuts logging.
        </p>
      </div>

      <div className="relative z-10 space-y-3">
        {savedAccounts.length > 0 && (
          <div className="space-y-2 pb-1">
            <p className={`text-[11px] font-display font-bold uppercase tracking-wider px-1 ${theme.textMuted}`}>
              Saved Accounts
            </p>
            <div className="space-y-2">
              {savedAccounts.map((profile) => (
                <div
                  key={profile.email}
                  className={`w-full p-3 rounded-2xl flex items-center justify-between gap-2 ${theme.cardElevated}`}
                >
                  <button
                    type="button"
                    onClick={() => onGoogleLogin(profile.email)}
                    className="flex flex-1 items-center gap-3 min-w-0 text-left cursor-pointer tactile-press"
                  >
                    {profile.avatar ? (
                      <img
                        src={profile.avatar}
                        alt={profile.name}
                        className={`w-10 h-10 rounded-full object-cover shrink-0 border-2 ${theme.badgeBorder}`}
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div
                        className={`w-10 h-10 rounded-full border-2 font-display font-bold text-sm flex items-center justify-center shrink-0 ${theme.accentBadge} ${theme.badgeBorder}`}
                      >
                        {String(profile.name || profile.email || 'U').charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 text-left">
                      <p className={`text-xs font-bold truncate ${theme.textPrimary}`}>{profile.name}</p>
                      <p className={`text-[11px] truncate ${theme.textSecondary}`}>{profile.email}</p>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${profile.email} from saved accounts`}
                    onClick={(e) => onRemoveSavedAccount(profile.email, e)}
                    className={`w-8 h-8 flex items-center justify-center rounded-full shrink-0 transition-colors ${theme.textMuted} ${theme.expenseHoverText}`}
                    title="Remove saved account"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => onGoogleLogin('')}
          className={`w-full py-4 px-4 sm:px-5 font-display font-bold text-sm sm:text-base rounded-full flex items-center justify-center gap-2.5 sm:gap-3 tactile-press ${theme.primaryBtnExpense}`}
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
            <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
          </svg>
          {savedAccounts.length > 0 ? 'Use another Google Account' : 'Continue with Google'}
        </button>

        <p className={`text-[11px] text-center leading-relaxed ${theme.textMuted}`}>
          Google Sign-In is used solely to synchronize your ledger across devices. Read our{' '}
          <a href="/privacy.html" className={`underline font-bold ${theme.textSecondary}`}>
            Privacy Policy
          </a>
          {' · '}
          <a href="mailto:kalppatel132008@gmail.com" className={`underline font-bold ${theme.textSecondary}`}>
            Support
          </a>
        </p>
      </div>
      </div>
    </div>
  );
}
