import { Nyu, NyuScene } from '@uwusuite/design';

// The installer's moments, with the package's painted Nyu (poses in /nyu/, see main.tsx).
// Decorative only; the sentence beside the picture is the message.

const SIZE = 'h-40 w-auto';

export const WelcomeScene = () => <Nyu pose="box" className={SIZE} />;
export const WorkingScene = () => <Nyu pose="wartet" motion="bob" className={SIZE} />;
export const DoneScene = () => <NyuScene name="done" className={SIZE} />;
/** A real error shows no Nyu (UwUSuite Design 2.0). */
export const ErrorScene = () => null;
export const PuzzledScene = () => <Nyu pose="guckt" className={SIZE} />;
export const GoodbyeScene = () => <NyuScene name="goodbye" className={SIZE} />;
