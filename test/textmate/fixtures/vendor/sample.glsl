#version 330 core
layout (location = 0) in vec3 aPos;
uniform mat4 model;
out vec4 vColor;
// main
void main() {
    vec4 p = model * vec4(aPos, 1.0);
    gl_Position = p;
    vColor = vec4(clamp(p.xyz, 0.0, 1.0), 1.0); /* colour */
}
