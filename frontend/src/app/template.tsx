/**
 * Wraps every page and remounts on each navigation, so the new page's content eases in (200ms) while the
 * header and footer stay put. Off for people who ask their device to reduce motion.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 flex-col animate-in duration-200 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:animate-none">
      {children}
    </div>
  );
}
