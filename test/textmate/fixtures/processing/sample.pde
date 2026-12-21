// bouncing ball
float x = 0, speed = 2.5;

void setup() {
  size(400, 200);
  noStroke();
}

void draw() {
  background(255);
  x += speed;
  if (x > width || x < 0) speed *= -1;
  fill(color(200, 0, 0));
  ellipse(x, height / 2, 20, 20);
}
