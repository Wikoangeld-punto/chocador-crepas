# Dockerfile para Checador Pro 360 en la Nube (Render, Railway, Fly.io, etc.)
FROM ruby:3.2-alpine

# Instalar dependencias del sistema para sqlite3 nativo y zona horaria
RUN apk add --no-cache build-base sqlite-dev sqlite tzdata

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
