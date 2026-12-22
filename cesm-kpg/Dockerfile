# cesm-kpg — the CESM 2.1.3 toolchain for the Chicxulub reconstruction
# (CHICXULUB_CESM_PLAN.md, phase P0). It builds the COMPILERS AND LIBRARIES
# only; the CESM source is fetched by fetch-cesm.sh into a volume, because a
# pinned tag + two recorded patches is more reviewable than a 1.5 GB layer.
#
# Deliberate choices (each measured on the first build, 2026-12-21):
#  - Ubuntu 22.04: gfortran 11. CESM 2.1's Fortran predates gfortran 10's
#    argument-mismatch and BOZ checks, so the machine file adds
#    -fallow-argument-mismatch -fallow-invalid-boz (see cime/config_compilers.xml).
#  - OpenMPI from the distribution, serial NetCDF-C/Fortran (no PnetCDF:
#    PIO falls back to netcdf, fine at the 1.9x2.5 / f19 test scale).
#  - The image is a TOOLCHAIN. Bit-for-bit reproducibility needs the same image
#    digest, the same processor layout and the same source tree — record all
#    three with every run (run-p0.sh writes them to the run log).
FROM ubuntu:22.04
ENV DEBIAN_FRONTEND=noninteractive
# Optional extra CA for a TLS-intercepting build proxy: drop *.crt into certs/
# (gitignored). With none present the build uses the stock mirrors unchanged.
COPY certs/ /tmp/certs/
RUN if ls /tmp/certs/*.crt >/dev/null 2>&1; then \
      sed -i 's#http://#https://#g' /etc/apt/sources.list && \
      cat /tmp/certs/*.crt > /etc/apt/extra-ca.crt && \
      echo 'Acquire::https::CAInfo "/etc/apt/extra-ca.crt";' > /etc/apt/apt.conf.d/99extra-ca; fi
RUN apt-get update && apt-get install -y --no-install-recommends \
      gfortran gcc g++ make cmake m4 \
      libopenmpi-dev openmpi-bin \
      libnetcdf-dev libnetcdff-dev netcdf-bin \
      liblapack-dev libblas-dev \
      perl libxml-libxml-perl libxml2-utils \
      python3 python-is-python3 python3-numpy python3-netcdf4 python3-matplotlib \
      subversion git wget curl ca-certificates time \
 && rm -rf /var/lib/apt/lists/* \
 && if ls /tmp/certs/*.crt >/dev/null 2>&1; then cp /tmp/certs/*.crt /usr/local/share/ca-certificates/ && update-ca-certificates; fi
# PIO's FindNetCDF looks for lib/ and include/ under ONE prefix; Debian splits
# them (multiarch libs), so give it a prefix that joins the two.
RUN mkdir -p /opt/netcdf && ln -s /usr/lib/x86_64-linux-gnu /opt/netcdf/lib \
 && ln -s /usr/include /opt/netcdf/include && ln -s /usr/bin /opt/netcdf/bin
# CIME refuses to run as root unless told; MPI likewise.
ENV OMPI_ALLOW_RUN_AS_ROOT=1 OMPI_ALLOW_RUN_AS_ROOT_CONFIRM=1 \
    CIME_MODEL=cesm USER=cesm
COPY cime/ /root/.cime/
WORKDIR /work
