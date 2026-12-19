import { useEffect, useRef, useState } from 'react';
import { ApiClientError, getAuthConfig, loginWithGoogle } from '../api';
import type { User } from '../types';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
            auto_select?: boolean;
            cancel_on_tap_outside?: boolean;
            use_fedcm_for_prompt?: boolean;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              width?: number;
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              logo_alignment?: 'left' | 'center';
            },
          ) => void;
          prompt: () => void;
          cancel: () => void;
        };
      };
    };
  }
}

interface GoogleSignInButtonProps {
  mode: 'login' | 'register';
  onAuthenticated: (user: User) => void;
  onError: (message: string) => void;
}

const GSI_SCRIPT_ID = 'google-identity-services-script';

function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.google?.accounts?.id) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const existing = document.getElementById(GSI_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In.')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.id = GSI_SCRIPT_ID;
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Sign-In.'));
    document.head.appendChild(script);
  });
}

export function GoogleSignInButton({
  mode,
  onAuthenticated,
  onError,
}: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [clientId, setClientId] = useState<string | null>(
    (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim() || null,
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (clientId) return;
    let active = true;
    getAuthConfig().then((cfg) => {
      if (active && cfg.googleClientId) {
        setClientId(cfg.googleClientId);
      }
    });
    return () => {
      active = false;
    };
  }, [clientId]);

  useEffect(() => {
    if (!clientId || !containerRef.current) return;
    let active = true;

    loadGsiScript()
      .then(() => {
        if (!active || !containerRef.current || !window.google?.accounts?.id) return;

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response.credential) {
              onError('Google sign-in did not return a credential.');
              return;
            }
            setBusy(true);
            try {
              const user = await loginWithGoogle(response.credential);
              onAuthenticated(user);
            } catch (err) {
              onError(err instanceof ApiClientError ? err.message : 'Google sign-in failed.');
            } finally {
              setBusy(false);
            }
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        containerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          shape: 'rectangular',
          width: Math.min(360, containerRef.current.offsetWidth || 320),
          text: mode === 'register' ? 'signup_with' : 'continue_with',
          logo_alignment: 'left',
        });

        // Trigger Google One-Tap prompt smoothly
        try {
          window.google.accounts.id.prompt();
        } catch {
          // One-Tap may be suppressed by browser cooldowns — rendered button still works
        }
      })
      .catch(() => {
        // Silently ignore if script is blocked by extensions
      });

    return () => {
      active = false;
      try {
        window.google?.accounts?.id?.cancel();
      } catch {
        // no-op
      }
    };
  }, [clientId, mode, onAuthenticated, onError]);

  if (!clientId) {
    return null;
  }

  return (
    <div className="space-y-2">
      <div
        ref={containerRef}
        className={`w-full flex justify-center min-h-[42px] ${busy ? 'opacity-60 pointer-events-none' : ''}`}
      />
      {busy && (
        <p className="text-center text-[11px] font-mono text-ink-muted">
          Signing in with Google...
        </p>
      )}
    </div>
  );
}
