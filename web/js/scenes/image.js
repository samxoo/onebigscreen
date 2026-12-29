/** An uploaded photo. */
export default function image(stage, { media }) {
  const picture = document.createElement('img');
  picture.src = `/media/${media}`;
  picture.alt = '';
  stage.addToWall(picture);
}
