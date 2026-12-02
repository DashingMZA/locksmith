import { mount, Subpage } from "./pages";
import { ProductPage } from "./sections/ProductPage";

// The page of one product: /products/<id>/. The id is the folder the page is served from.
mount(
  <Subpage>
    <ProductPage id={window.location.pathname.split("/").filter(Boolean)[1] ?? ""} />
  </Subpage>,
);
