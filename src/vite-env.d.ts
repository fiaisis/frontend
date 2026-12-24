/// <reference types="vite/client" />

declare module '*.svg?raw' {
  const content: string;
  export default content;
}

type FiaImageAsset = { avif?: string; fallback: string };

declare module '*?fia-image=instrument' {
  const image: FiaImageAsset;
  export default image;
}

declare module '*?fia-image=hero' {
  const image: FiaImageAsset;
  export default image;
}

declare module '*?fia-image=heroMobile' {
  const image: FiaImageAsset;
  export default image;
}

declare module '*?fia-image=facility' {
  const image: FiaImageAsset;
  export default image;
}

declare module '*?fia-image=decoration' {
  const image: FiaImageAsset;
  export default image;
}
