// Opal's own test text for the Stan grammar (MIT, Opal contributors)
#include my-functions.stan
functions {
  /* A user-defined density */
  real foo_lpdf(real y, vector theta) {
    return normal_lpdf(y | theta[1], theta[2]);
  }
  vector shm(real t, vector y, real theta) {
    vector[2] dydt;
    dydt[1] = y[2];
    dydt[2] = -y[1] - theta * y[2];
    return dydt;
  }
  void check(int n) {
    if (n < 0) reject("n must be non-negative; found n=", n);
  }
}
data {
  int<lower=1> N;
  array[N] real y;
  vector<lower=-1, upper=1>[3] rho;
  real<offset=mu, multiplier=sigma> x;
  real<lower=min(y), upper=max(y)> phi;
  tuple(int, vector[3], complex) abc;
}
transformed data {
  real total = sum(y) / N;
  complex z = 1.5e3 + 2i;
  matrix[3, 3] A = diag_matrix(rep_vector(1.0, 3))';
}
parameters {
  real mu;
  real<lower=0> sigma;
  simplex[5] theta;
  cholesky_factor_corr[4] L;
}
transformed parameters {
  vector[N] w = rep_vector(0, N) .* exp(mu);
}
model {
  mu ~ normal(0, 10);
  sigma ~ cauchy(0, 5) T[0, ];
  for (n in 1:N) {
    target += normal_lpdf(y[n] | mu, sigma);
  }
  while (0) break;
  array[2] vector[2] ys = ode_rk45(shm, [1.0, 0.0]', 0.0, {1.0, 2.0}, 0.15);
}
generated quantities {
  real y_rep = normal_rng(mu, sigma);
  int k = 7 %/% 2;
  print("mu = ", mu, " total ", 1_000);
}
