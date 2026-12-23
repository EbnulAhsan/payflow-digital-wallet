import { useTheme } from '../theme/useTheme';
import Icon from './Icon';

// 44px pill switch: the knob slides and shows the sun or the moon.
export default function ThemeToggle({
  className = '',
}: {
  className?: string;
}) {
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`pf-icon-btn pf-theme-toggle ${className}`}
    >
      <span className="pf-theme-knob">
        <Icon name={dark ? 'moon' : 'sun'} size={18} />
      </span>
    </button>
  );
}
