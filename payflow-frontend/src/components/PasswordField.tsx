import { useState, type ComponentProps } from 'react';
import Icon from './Icon';

// A password input with a show/hide eye button. It takes the same props as
// <input>, so react-hook-form's register() spreads straight onto it.
export default function PasswordField({
  className = 'pf-input',
  containerClassName = '',
  toggleLabel = 'password',
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & {
  containerClassName?: string;
  // Names the eye button: "Show <toggleLabel>" / "Hide <toggleLabel>".
  toggleLabel?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <div className={`relative ${containerClassName}`}>
      <input
        {...props}
        type={visible ? 'text' : 'password'}
        className={className}
        style={{ paddingRight: 52 }}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={`${visible ? 'Hide' : 'Show'} ${toggleLabel}`}
        aria-pressed={visible}
        className="pf-eye"
      >
        <Icon name={visible ? 'eye-off' : 'eye'} />
      </button>
    </div>
  );
}
