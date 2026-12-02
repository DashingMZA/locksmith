import { useState } from "react";
import { Footer } from "./sections/Footer";
import { Header } from "./sections/Header";
import { Hero } from "./sections/Hero";
import { How } from "./sections/How";
import { Join } from "./sections/Join";
import { Open } from "./sections/Open";
import { Problem } from "./sections/Problem";
import { Product } from "./sections/Product";
import { Progress } from "./sections/Progress";
import { Security } from "./sections/Security";

// The page, top to bottom. To grow it, add a section file and a line here (and a link in Header.tsx if it
// deserves one). The words are in content.ts.
export function App() {
  // The email that joined, shared by the two copies of the form.
  const [joined, setJoined] = useState<string | null>(null);
  return (
    <>
      <a href="#main" className="site-skip">
        Skip to the content
      </a>
      <Header />
      <main id="main">
        <Hero joined={joined} onJoined={setJoined} />
        <Problem />
        <How />
        <Product />
        <Security />
        <Open />
        <Progress />
        <Join joined={joined} onJoined={setJoined} />
      </main>
      <Footer />
    </>
  );
}
