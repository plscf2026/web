import React, { useState, useEffect } from 'react';

interface CommitteeMemberAvatarProps {
  src?: string | null;
  name: string;
  className?: string;
}

export const CommitteeMemberAvatar: React.FC<CommitteeMemberAvatarProps> = ({
  src,
  name,
  className = 'w-full h-full object-cover rounded-full',
}) => {
  const [hasError, setHasError] = useState(false);
  const trimmedSrc = (src || '').trim();

  useEffect(() => {
    setHasError(false);
  }, [trimmedSrc]);

  if (trimmedSrc && !hasError) {
    return (
      <img
        src={trimmedSrc}
        alt={name}
        className={className}
        loading="lazy"
        onError={() => setHasError(true)}
      />
    );
  }

  const initials = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  return (
    <div
      className="w-full h-full rounded-full bg-gradient-to-br from-sky-100 via-slate-100 to-sky-200 text-[#0284C7] flex flex-col items-center justify-center select-none"
      aria-label={name}
    >
      {initials ? (
        <span className="font-extrabold tracking-tight text-sm sm:text-base">{initials}</span>
      ) : (
        <svg viewBox="0 0 24 24" className="w-3/5 h-3/5 text-slate-400" fill="currentColor" aria-hidden="true">
          <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
        </svg>
      )}
    </div>
  );
};
