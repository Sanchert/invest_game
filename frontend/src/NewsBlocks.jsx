import { useState } from 'react';
import { parseBlocks } from './formatNews.js';
import Lightbox from './Lightbox.jsx';

function NewsImage({ src, caption, zoomable, brief, onOpen }) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <figure className={`news-figure ${brief ? 'news-figure--brief' : ''}`}>
        <div className="news-image-fallback">
          {caption || src.replace(/^media\//, '')}
        </div>
        {caption && <figcaption>{caption}</figcaption>}
      </figure>
    );
  }

  return (
    <figure className={`news-figure ${brief ? 'news-figure--brief' : ''}`}>
      <img
        src={`/${src}`}
        alt={caption || 'Изображение'}
        loading={zoomable ? 'lazy' : 'eager'}
        className={`${zoomable ? 'is-zoomable' : ''} ${brief ? 'news-image--brief' : ''}`.trim()}
        onClick={() => zoomable && onOpen({ src: `/${src}`, alt: caption || 'Изображение' })}
        onError={() => setFailed(true)}
      />
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
}

export default function NewsBlocks({ text, zoomable = false }) {
  const blocks = parseBlocks(text);
  const [zoom, setZoom] = useState(null);

  return (
    <>
      {blocks.map((b, i) => {
        if (b.type === 'heading') {
          return <h3 key={i} className="news-heading">{b.text}</h3>;
        }

        if (b.type === 'subheading') {
          return <h4 key={i} className="news-subheading">{b.text}</h4>;
        }

        if (b.type === 'ul') {
          return (
            <ul key={i} className="news-list">
              {b.items.map((it, j) => <li key={j}>{it.text}</li>)}
            </ul>
          );
        }

        if (b.type === 'ol') {
          const start = b.items.find((it) => Number.isFinite(it.value))?.value;
          return (
            <ol
              key={i}
              className="news-list news-list--ordered"
              start={start && start !== 1 ? start : undefined}
            >
              {b.items.map((it, j) => (
                <li key={j} value={it.value}>{it.text}</li>
              ))}
            </ol>
          );
        }

        if (b.type === 'image') {
          return (
            <NewsImage
              key={i}
              src={b.src}
              caption={b.caption}
              zoomable={zoomable}
              onOpen={setZoom}
            />
          );
        }

        if (b.type === 'pause') {
          return <div key={i} className="news-pause" data-pause="true" />;
        }

        return <p key={i} className="news-paragraph">{b.text}</p>;
      })}

      {zoom && <Lightbox src={zoom.src} alt={zoom.alt} onClose={() => setZoom(null)} />}
    </>
  );
}
