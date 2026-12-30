<h1 align="center">One Big Screen</h1>

<p align="center">
  <b>Put your phones on a table. Take one photo. Now they are one big screen.</b>
</p>

<p align="center">
  <a href="https://onebigscreen.samxoo.workers.dev/table"><picture><source type="image/avif" srcset="docs/film.avif"><img src="docs/film.webp" width="880" alt="Friends put eight phones and tablets on a table and open a link. One photo later, a large fish swims across all of them, then a film plays on them, and then they count down to midnight."></picture></a>
</p>

<p align="center">
  Try it now: <a href="https://onebigscreen.samxoo.workers.dev/table"><b>with pretend phones</b></a> or <a href="https://onebigscreen.samxoo.workers.dev"><b>with your own</b></a>.
</p>

<p align="center">
  No app. No account. It works in the browser of any phone, tablet or laptop.
</p>

## Get your own, free, in one click

The links above are shared by everybody, so on a busy day they may be out for a while. Your own copy is only for you and your friends.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/samxoo/onebigscreen)

You need a GitHub account and a Cloudflare account. Both are free. Click the button, connect your GitHub account, leave everything else as it is, and press *Deploy*. When it is done, you get a link that is yours to keep and to share.

## How to use it

1. **Open your link** on one phone. It shows a QR code.
2. **Scan the code** with all the other phones, and tap *Join*.
3. **Put them next to each other.** Crooked is fine.
4. **Take the photo** with the first phone. Get all the screens in the picture.

That's it. Fish will swim from phone to phone. Now pick something else to show.

## What can it show?

- **YouTube.** Paste a link, and it plays on all the phones together.
- **Your computer's screen.** A film, a game, holiday pictures.
- **A photo or a video** from your phone.
- **Your own words**, in letters as tall as the table.
- **A countdown to midnight**, with fireworks.
- **Fish.** Touch a phone, and they come to your finger.

## Questions people ask

**Which phones can join?** All of them, as long as the browser is not very old. Mix iPhones, Androids, tablets and laptops as you like.

**How many?** Up to 128. Four or more look best.

**Do we need the same Wi-Fi?** No. Any internet connection will do.

**Where does my photo of the table go?** Nowhere. Your phone works everything out by itself, and the photo never leaves it. Only what you choose to show is uploaded, to your own copy, and on Cloudflare it is deleted after a day.

**Somebody bumped the table.** Take a new photo.

**One phone is a little behind.** Give it a moment, it catches up on its own. If it keeps happening, the Wi-Fi is probably too busy.

**What does not work?** Some music videos refuse to play outside YouTube. Netflix and other protected films stay black when you share your screen. And on iPhones the browser's bars stay visible.

## Try it alone

[Here is a table](https://onebigscreen.samxoo.workers.dev/table) with eight pretend phones on it, right in your browser. You can even point a real phone at it and take the photo. Your own copy has such a table too: add `/table` to your link.

## Run it on your own computer

For parties without internet, or if you just like it that way. With [Rust](https://rustup.rs) installed:

```sh
git clone https://github.com/samxoo/onebigscreen
cd onebigscreen
cargo run --release
```

It shows a QR code. Phones on the same Wi-Fi can scan it and join.

## How does it do that?

Each phone shows two black and white squares, a bit like QR codes. From one photo of them, it is possible to work out exactly where every phone lies, how it is turned and how large it is. After that, each phone knows which piece of the picture is its own.

There is more in [How it works](docs/how-it-works.md), including how to add something new to show. Ideas and pull requests are welcome.

## Thank you

To the [Junkyard Jumbotron](https://github.com/mitmedialab/Junkyard-Jumbotron) from the MIT Media Lab, which had this idea in 2011. To [AprilTag](https://april.eecs.umich.edu/papers/details.php?name=wang2016iros), whose paper taught us how to find squares in photos. And to [Rubik](https://github.com/googlefonts/rubik), the typeface.

[MIT licence](LICENSE). Do what you like with it.
