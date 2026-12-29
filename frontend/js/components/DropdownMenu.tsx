import React, { useEffect, useId, useRef, useState } from 'react';

interface DropdownMenuProps {
  label: string;
  buttonClassName: string;
  buttonContent: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
}

const DropdownMenu = ({ label, buttonClassName, buttonContent, children }: DropdownMenuProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!isOpen) return undefined;

    const onMouseDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setIsOpen(false);
      buttonRef.current?.focus();
    };

    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  return (
    <div
      ref={containerRef}
      className="relative"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setIsOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        aria-controls={isOpen ? panelId : undefined}
        aria-expanded={isOpen}
        aria-label={label}
        className={`focus-ring ${buttonClassName}`}
        type="button"
        onClick={() => setIsOpen((open) => !open)}
      >
        {buttonContent}
      </button>

      {isOpen && (
        <div
          className="absolute top-full right-0 z-10 mt-2 w-64 rounded-2xl bg-surface-1 p-2 shadow-soft-lg"
          id={panelId}
        >
          {children(() => setIsOpen(false))}
        </div>
      )}
    </div>
  );
};

export default DropdownMenu;
