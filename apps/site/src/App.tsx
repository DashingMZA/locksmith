import { useState } from "react";
import { Closing } from "./sections/Closing";
import { Frame } from "./sections/Frame";
import { Hero } from "./sections/Hero";
import { Leak } from "./sections/Leak";
import { Nav } from "./sections/Nav";
import { Open } from "./sections/Open";
import { Platform } from "./sections/Platform";
import { Pricing } from "./sections/Pricing";
import { Products } from "./sections/Products";
import { Questions } from "./sections/Questions";
import { Readers } from "./sections/Readers";
import { Secrets } from "./sections/Secrets";
import { Ways } from "./sections/Ways";

// The page, top to bottom: every section is one screen tall (Ways holds two while its steps open). To grow it,
// add a section file and a line here, and a link in Nav.tsx if it deserves one. The words are in content.ts.
export function App() {
  // The email that joined, shared by the two copies of the form.
  const [joined, setJoined] = useState<string | null>(null);
  return (
    <>
      <a href="#main" className="skip">
        Skip to the content
      </a>
      <Nav />
      <main id="main">
        <Hero joined={joined} onJoined={setJoined} />
        <Leak />
        <Frame />
        <Ways />
        <Platform />
        <Products />
        <Secrets />
        <Readers />
        <Questions />
        <Open />
        <Pricing />
      </main>
      <Closing joined={joined} onJoined={setJoined} />
    </>
  );
}
