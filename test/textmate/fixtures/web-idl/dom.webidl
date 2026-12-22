// Opal's own test text for the Web IDL grammar (MIT, Opal contributors)
/* Shapes of a small DOM-like API */
[Exposed=Window, LegacyFactoryFunction=Picture(DOMString src, optional unsigned long width)]
interface Picture : HTMLElement {
  constructor();
  constructor(DOMString src);
  readonly attribute DOMString src;
  attribute unrestricted double ratio;
  attribute (Node or DOMString)? content;
  const unsigned short STATE_IDLE = 0;
  const long long BIG = -0x7FFF;
  const double EPSILON = 1.5e-10;
  const float NOT_A_NUMBER = NaN;
  static Promise<undefined> preload(sequence<USVString> urls, optional PreloadOptions options = {});
  [NewObject] Picture? cloneWith(record<DOMString, any> settings, boolean... flags);
  getter Node? item(unsigned long index);
  setter undefined (DOMString name, Node value);
  stringifier;
  iterable<DOMString, Picture>;
  async_iterable<Picture>;
};

partial interface Picture {
  [CEReactions] undefined reset(optional boolean hard = false);
};

interface mixin Decoded {
  readonly attribute FrozenArray<Uint8Array> frames;
};
Picture includes Decoded;

dictionary PreloadOptions : BaseOptions {
  required DOMString mode;
  unsigned long timeout = 3000;
  sequence<(long or DOMString)> hints = [];
  object? extra = null;
};

enum PictureState { "idle", "loading", "done" };

callback PictureCallback = undefined (Picture picture, ArrayBuffer data);
callback interface PictureListener {
  undefined handleEvent(Event event);
};

typedef (Picture or ImageBitmap or OffscreenCanvas) PictureSource;
typedef [EnforceRange] unsigned long long Size;

[Exposed=(Window,Worker), SecureContext]
namespace PictureUtils {
  bigint measure(PictureSource source);
  readonly attribute ObservableArray<symbol> tags;
};
