import { createContext, useContext } from 'react';

export const EnglishTitles = createContext<Record<string, string>>({});

export function Headline({ title }: { title: string }) {
  const english = useContext(EnglishTitles)[title];
  if (typeof english !== 'string' || !english.trim() || english === title) return <>{title}</>;
  return <>{english} <small className="translated-label" title={title}>(translated)</small></>;
}
