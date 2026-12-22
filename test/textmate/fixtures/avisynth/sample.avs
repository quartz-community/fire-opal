# deinterlace and resize
LoadPlugin("plugins/ffms2.dll")
src = FFVideoSource("input.mkv")
src = src.ConvertToYV12()
function Sharp(clip c, float "amount") {
    amount = Default(amount, 0.5)
    return c.Sharpen(amount)
}
Sharp(src, 0.3).LanczosResize(1280, 720)
