import { useEffect } from "react";
import { MockMarkup } from "./mock/Markup";
import { startMock } from "./mock/behaviors";

/**
 * The whole page is the mockup markup, rendered once by React; the prototype's
 * imperative layer (routing, theme, language, player, modals, boot sequence)
 * is started after mount by startMock().
 */
export default function App() {
  useEffect(() => {
    startMock();
  }, []);

  return <MockMarkup />;
}
