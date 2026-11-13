# Dockerfile para Checador Pro 360 en la Nube (Render, Railway, Fly.io, etc.)
FROM ruby:3.2-slim

# Instalar dependencias del sistema para sqlite3 nativo y zona horaria
RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    build-essential \
    libsqlite3-dev \
    sqlite3 \
    tzdata \
    && rm -rf /var/lib/apt/lists/*

# Configurar zona horaria (CDMX / México)
ENV TZ=America/Mexico_City

WORKDIR /app

# Instalar gemas
COPY Gemfile ./
RUN bundle config set --local without 'development test' && bundle install

# Copiar código de la aplicación
COPY . .

# Directorio de datos persistente (uploads y base de datos)
RUN mkdir -p /app/uploads /app/public/uploads

ENV PORT=10000
EXPOSE 10000

CMD ["ruby", "server.rb"]


