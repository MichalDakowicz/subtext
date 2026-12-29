import { AlertCircleIcon, CheckIcon } from './Icons';
import './ui.css';

export function Banner({ kind = 'error', message }: { kind?: 'error' | 'success'; message: string }) {
  return (
    <div className={`auth-banner auth-banner--${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <span className="auth-banner-icon">
        {kind === 'error' ? <AlertCircleIcon size={15} /> : <CheckIcon size={15} />}
      </span>
      <span>{message}</span>
    </div>
  );
}
